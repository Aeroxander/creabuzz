//! Async, RPC-backed signature verification for smart accounts.
//!
//! Extends [`crate::verifier`] with EIP-1271 (deployed accounts) and EIP-6492
//! (counterfactual accounts via a universal validator singleton). Unlike the
//! hermetic [`crate::verifier::EoaVerifier`], this module talks to an EVM
//! node over JSON-RPC and lives behind the `rpc` Cargo feature.
//!
//! ## Verification order (mirrors EIP-6492 §Verifier side)
//!
//! 1. If the signature is ERC-6492-wrapped and a validator singleton is
//!    configured, call `validator.isValidSig(signer, hash, wrappedSignature)`
//!    — the singleton performs the factory deployment and `isValidSignature`
//!    atomically.
//! 2. Else, if the account has code, call `account.isValidSignature` (EIP-1271).
//! 3. Else fall back to offline `ecrecover` (EOA).
//!
//! The [`JsonRpc`] trait is the seam that keeps unit tests off a live node: a
//! mock implementing it exercises all three branches deterministically.

use std::sync::Arc;

use serde_json::{json, Value};

use crate::erc6492::{
    decode_bytes4_return, encode_is_valid_sig, encode_is_valid_signature, is_erc6492_wrapped,
    ERC1271_SUCCESS,
};
use crate::error::EvmAuthError;
use crate::siwe::{personal_sign_digest, recover_address};
use crate::EvmAddress;

/// One block as the confirmation rule of a key server sees it: its number, its time in seconds and its hash
/// (`0x` and 64 lower-case hex digits).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BlockHead {
    /// Block number.
    pub number: u64,
    /// Block time, unix seconds, as the chain stamped it.
    pub timestamp: u64,
    /// Block hash, `0x` and 64 lower-case hex digits.
    pub hash: String,
}

/// Minimal Ethereum JSON-RPC surface needed for signature verification.
#[async_trait::async_trait]
pub trait JsonRpc: Send + Sync {
    /// `eth_getCode` — return the runtime bytecode at an address.
    async fn eth_get_code(&self, address: &EvmAddress) -> Result<Vec<u8>, EvmAuthError>;
    /// `eth_call` — execute a call against `to` with `data` and return the
    /// raw return data.
    async fn eth_call(&self, to: &EvmAddress, data: &[u8]) -> Result<Vec<u8>, EvmAuthError>;
    /// `eth_call` at a block tag (`latest`, `safe`, `finalized`, `earliest`,
    /// `pending`), a `0x` hex block number, or a block hash (`0x` and 64 hex
    /// digits, sent as `{"blockHash": ..}` per EIP-1898, so the call runs on
    /// exactly that block or fails). Transports that cannot select a block
    /// fall back to [`JsonRpc::eth_call`], which reads `latest`.
    async fn eth_call_at(
        &self,
        to: &EvmAddress,
        data: &[u8],
        _block: &str,
    ) -> Result<Vec<u8>, EvmAuthError> {
        self.eth_call(to, data).await
    }
    /// `eth_getBlockByNumber(selector, false)`: the block's number, time and hash. `selector` is a block tag or a
    /// `0x` hex number (never a hash). The default answers an error, so transports that cannot read blocks
    /// (test doubles that only answer calls) need not implement it.
    async fn eth_block(&self, _selector: &str) -> Result<BlockHead, EvmAuthError> {
        Err(EvmAuthError::Rpc(
            "this transport cannot read blocks".into(),
        ))
    }
    /// `eth_syncing`: true while the node says it is still catching up. The default answers an error.
    async fn eth_syncing(&self) -> Result<bool, EvmAuthError> {
        Err(EvmAuthError::Rpc(
            "this transport cannot read the sync state".into(),
        ))
    }
}

/// True for a named block tag.
fn is_block_tag(block: &str) -> bool {
    matches!(
        block,
        "latest" | "safe" | "finalized" | "earliest" | "pending"
    )
}

/// True for a `0x` block number of at most 16 hex digits.
fn is_block_number(block: &str) -> bool {
    block
        .strip_prefix("0x")
        .is_some_and(|n| !n.is_empty() && n.len() <= 16 && n.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// True for a block hash: `0x` and exactly 64 hex digits.
fn is_block_hash(block: &str) -> bool {
    block
        .strip_prefix("0x")
        .is_some_and(|n| n.len() == 64 && n.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// The JSON a block selector goes out as: a string for a tag or number, `{"blockHash": h, "requireCanonical": true}`
/// for a hash (EIP-1898; the node must then answer on that block or fail, and fail for a block that is no longer
/// on the canonical chain).
fn block_param(block: &str) -> Option<Value> {
    if is_block_hash(block) {
        Some(json!({ "blockHash": block, "requireCanonical": true }))
    } else if is_block_tag(block) || is_block_number(block) {
        Some(Value::String(block.to_string()))
    } else {
        None
    }
}

/// A quantity the node must send as `0x` and 1 to 16 hex digits.
fn quantity(value: &Value, what: &str) -> Result<u64, EvmAuthError> {
    value
        .as_str()
        .filter(|s| is_block_number(s))
        .and_then(|s| u64::from_str_radix(&s[2..], 16).ok())
        .ok_or_else(|| EvmAuthError::Rpc(format!("block {what} is not a hex number")))
}

/// Reads an `eth_getBlockByNumber` answer strictly: a null, a missing field or a field that is not hex is an error.
fn parse_block(result: &Value) -> Result<BlockHead, EvmAuthError> {
    if result.is_null() {
        return Err(EvmAuthError::Rpc("block not found".into()));
    }
    let field = |name: &str| {
        result
            .get(name)
            .ok_or_else(|| EvmAuthError::Rpc(format!("block has no {name}")))
    };
    let hash = field("hash")?
        .as_str()
        .filter(|h| is_block_hash(h))
        .ok_or_else(|| EvmAuthError::Rpc("block hash is not 32 bytes of hex".into()))?
        .to_ascii_lowercase();
    Ok(BlockHead {
        number: quantity(field("number")?, "number")?,
        timestamp: quantity(field("timestamp")?, "timestamp")?,
        hash,
    })
}

/// An error and everything under it ("error sending request" alone says nothing about why).
fn error_chain(error: &dyn std::error::Error) -> String {
    let mut text = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        text.push_str(": ");
        text.push_str(&cause.to_string());
        source = cause.source();
    }
    text
}

/// JSON-RPC transport over an HTTP endpoint (`http(s)://…`).
pub struct HttpJsonRpc {
    client: reqwest::Client,
    url: String,
}

/// Time to establish the connection to the node.
const RPC_CONNECT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);
/// Time for a whole request, response included. Signature verification sits on
/// the sign-in path, so a slow or hostile node must not be able to hold it.
const RPC_REQUEST_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);
/// Largest response body accepted (`eth_getCode` of a 24 KiB contract is ~48 KiB
/// of hex; this leaves generous room and no more).
const RPC_MAX_RESPONSE_BYTES: usize = 256 * 1024;

impl HttpJsonRpc {
    /// Build a transport for a bare node URL (e.g. `$BUZZ_ETH_RPC_URL`), with
    /// connect and request timeouts and a response size cap.
    pub fn new(url: &str) -> Self {
        // A failed builder (no TLS backend) falls back to the default client,
        // which is still bounded per request below.
        let client = reqwest::Client::builder()
            .connect_timeout(RPC_CONNECT_TIMEOUT)
            .timeout(RPC_REQUEST_TIMEOUT)
            .build()
            .unwrap_or_default();
        Self {
            client,
            url: url.to_string(),
        }
    }

    async fn call(&self, method: &str, params: Value) -> Result<Value, EvmAuthError> {
        let resp = self
            .client
            .post(&self.url)
            .json(&json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": method,
                "params": params,
            }))
            .timeout(RPC_REQUEST_TIMEOUT)
            .send()
            .await
            // A hosted node's key often sits in its URL, and reqwest prints the URL in its errors.
            .map_err(|e| {
                EvmAuthError::Rpc(format!("transport: {}", error_chain(&e.without_url())))
            })?;
        let mut resp = resp;
        if resp
            .content_length()
            .is_some_and(|n| n > RPC_MAX_RESPONSE_BYTES as u64)
        {
            return Err(EvmAuthError::Rpc("response too large".into()));
        }
        // Read in chunks so a body with no declared length is capped too.
        let mut raw: Vec<u8> = Vec::new();
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| EvmAuthError::Rpc(format!("bad response: {}", e.without_url())))?
        {
            if raw.len() + chunk.len() > RPC_MAX_RESPONSE_BYTES {
                return Err(EvmAuthError::Rpc("response too large".into()));
            }
            raw.extend_from_slice(&chunk);
        }
        let body: Value = serde_json::from_slice(&raw)
            .map_err(|e| EvmAuthError::Rpc(format!("bad response: {e}")))?;
        if let Some(err) = body.get("error") {
            return Err(EvmAuthError::Rpc(format!("{err}")));
        }
        body.get("result")
            .cloned()
            .ok_or_else(|| EvmAuthError::Rpc("missing result".into()))
    }
}

#[async_trait::async_trait]
impl JsonRpc for HttpJsonRpc {
    async fn eth_get_code(&self, address: &EvmAddress) -> Result<Vec<u8>, EvmAuthError> {
        let hex = self
            .call("eth_getCode", json!([address.to_hex(), "latest"]))
            .await?
            .as_str()
            .ok_or_else(|| EvmAuthError::Rpc("eth_getCode returned non-string".into()))?
            .to_string();
        let strip = hex.strip_prefix("0x").unwrap_or(&hex);
        hex::decode(strip).map_err(|e| EvmAuthError::Rpc(format!("eth_getCode hex: {e}")))
    }

    async fn eth_call(&self, to: &EvmAddress, data: &[u8]) -> Result<Vec<u8>, EvmAuthError> {
        self.eth_call_at(to, data, "latest").await
    }

    async fn eth_call_at(
        &self,
        to: &EvmAddress,
        data: &[u8],
        block: &str,
    ) -> Result<Vec<u8>, EvmAuthError> {
        let param = block_param(block)
            .ok_or_else(|| EvmAuthError::Rpc(format!("bad block selector {block:?}")))?;
        let tx = json!({
            "to": to.to_hex(),
            "data": format!("0x{}", hex::encode(data)),
        });
        let hex = self
            .call("eth_call", json!([tx, param]))
            .await?
            .as_str()
            .ok_or_else(|| EvmAuthError::Rpc("eth_call returned non-string".into()))?
            .to_string();
        let strip = hex.strip_prefix("0x").unwrap_or(&hex);
        hex::decode(strip).map_err(|e| EvmAuthError::Rpc(format!("eth_call hex: {e}")))
    }

    async fn eth_block(&self, selector: &str) -> Result<BlockHead, EvmAuthError> {
        if !is_block_tag(selector) && !is_block_number(selector) {
            return Err(EvmAuthError::Rpc(format!(
                "bad block selector {selector:?}"
            )));
        }
        let result = self
            .call("eth_getBlockByNumber", json!([selector, false]))
            .await?;
        parse_block(&result)
    }

    async fn eth_syncing(&self) -> Result<bool, EvmAuthError> {
        match self.call("eth_syncing", json!([])).await? {
            Value::Bool(false) => Ok(false),
            Value::Object(_) => Ok(true),
            _ => Err(EvmAuthError::Rpc(
                "eth_syncing is neither false nor an object".into(),
            )),
        }
    }
}

/// Decode a validator's boolean answer strictly.
///
/// Two shapes are valid: the universal validator's single byte (`0x00`/`0x01`)
/// and a standard 32-byte ABI `bool` (thirty-one zero bytes then `0x00`/`0x01`).
/// An empty return (a call that reached no code) is `false`. Anything else is
/// an error — in particular a 32-byte word that merely *starts* with `0x01`
/// must not read as `true`, and one ending in `0x01` must not read as `false`.
fn parse_bool_return(data: &[u8]) -> Result<bool, EvmAuthError> {
    match data {
        [] => Ok(false),
        [0] => Ok(false),
        [1] => Ok(true),
        word if word.len() == 32 && word[..31].iter().all(|b| *b == 0) => match word[31] {
            0 => Ok(false),
            1 => Ok(true),
            other => Err(EvmAuthError::Rpc(format!(
                "unexpected validator bool 0x{other:02x}"
            ))),
        },
        other => Err(EvmAuthError::Rpc(format!(
            "unexpected validator return of {} bytes",
            other.len()
        ))),
    }
}

/// RPC-backed verifier for smart (and EOA) accounts.
#[derive(Clone)]
pub struct RpcSignatureVerifier {
    rpc: Arc<dyn JsonRpc>,
    /// Optional ERC-6492 universal validator singleton address. Required to
    /// validate counterfactual (undeployed) accounts.
    erc6492_validator: Option<EvmAddress>,
}

impl RpcSignatureVerifier {
    /// Build a verifier from a bare RPC URL.
    pub fn new(url: &str) -> Self {
        Self {
            rpc: Arc::new(HttpJsonRpc::new(url)),
            erc6492_validator: None,
        }
    }

    /// Attach an ERC-6492 universal validator singleton for counterfactual
    /// (predeploy) signatures.
    pub fn with_erc6492_validator(mut self, validator: EvmAddress) -> Self {
        self.erc6492_validator = Some(validator);
        self
    }

    /// Inject a transport for tests.
    pub fn from_transport(rpc: Arc<dyn JsonRpc>) -> Self {
        Self {
            rpc,
            erc6492_validator: None,
        }
    }

    /// Verify a signed `message` claims control of `address`. Mirrors the
    /// EIP-6492 §Verifier side ordering with an EOA fallback.
    pub async fn verify_personal_sign(
        &self,
        address: &EvmAddress,
        message: &[u8],
        signature_hex: &str,
    ) -> Result<bool, EvmAuthError> {
        let hex_str = signature_hex.strip_prefix("0x").unwrap_or(signature_hex);
        let sig = hex::decode(hex_str)
            .map_err(|e| EvmAuthError::InvalidSignature(format!("not hex: {e}")))?;
        let digest = personal_sign_digest(message);
        self.verify_hash(address, &digest, &sig).await
    }

    /// Verify that `sig` is a valid signature by `address` over the 32-byte `digest`, with no further wrapping: an
    /// EIP-712 digest, say, rather than a `personal_sign` message. A deployed account answers through EIP-1271, so a
    /// smart account (a passkey account, say) is accepted exactly when the account itself says so; a counterfactual
    /// one goes through the EIP-6492 validator when one is configured; an address with no code must be an EOA.
    pub async fn verify_hash(
        &self,
        address: &EvmAddress,
        digest: &[u8; 32],
        sig: &[u8],
    ) -> Result<bool, EvmAuthError> {
        // 1a. Counterfactual wrapper → universal validator singleton.
        if is_erc6492_wrapped(sig) {
            if let Some(validator) = self.erc6492_validator {
                let data = encode_is_valid_sig(address, digest, sig);
                let ret = self.rpc.eth_call(&validator, &data).await?;
                return parse_bool_return(&ret);
            }
            // Wrapped but no validator configured: cannot deploy/validate.
            return Err(EvmAuthError::Rpc(
                "erc6492 signature but no erc6492_validator configured".into(),
            ));
        }

        let code = self.rpc.eth_get_code(address).await?;

        // 2. Deployed account → EIP-1271 `isValidSignature`.
        if !code.is_empty() {
            let data = encode_is_valid_signature(digest, sig);
            let ret = self.rpc.eth_call(address, &data).await?;
            let magic = decode_bytes4_return(&ret)?;
            return Ok(magic == ERC1271_SUCCESS);
        }

        // 3. No code → EOA `ecrecover` requires a 65-byte r‖s‖v signature.
        let sig_65: [u8; 65] = sig
            .try_into()
            .map_err(|_| EvmAuthError::InvalidSignature("expected 65-byte signature".into()))?;
        let recovered = recover_address(digest, &sig_65)?;
        Ok(&recovered == address)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::siwe::personal_sign_digest;
    use k256::ecdsa::SigningKey;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    struct MockRpc {
        // (has_code, validated) per configured scenario.
        code: Mutex<Vec<Vec<u8>>>,
        call_results: Mutex<Vec<Vec<u8>>>,
        calls: AtomicUsize,
    }

    impl MockRpc {
        fn new(code: Vec<Vec<u8>>, call_results: Vec<Vec<u8>>) -> Self {
            Self {
                code: Mutex::new(code),
                call_results: Mutex::new(call_results),
                calls: AtomicUsize::new(0),
            }
        }
    }

    #[async_trait::async_trait]
    impl JsonRpc for MockRpc {
        async fn eth_get_code(&self, _address: &EvmAddress) -> Result<Vec<u8>, EvmAuthError> {
            let mut c = self.code.lock().unwrap();
            Ok(if c.is_empty() {
                Vec::new()
            } else {
                c.remove(0)
            })
        }

        async fn eth_call(&self, _to: &EvmAddress, _data: &[u8]) -> Result<Vec<u8>, EvmAuthError> {
            let mut c = self.call_results.lock().unwrap();
            self.calls.fetch_add(1, Ordering::SeqCst);
            if c.is_empty() {
                Ok(Vec::new())
            } else {
                Ok(c.remove(0))
            }
        }
    }

    fn key() -> SigningKey {
        SigningKey::from_slice(&[7u8; 32]).unwrap()
    }
    fn addr() -> EvmAddress {
        EvmAddress::from_verifying_key(key().verifying_key())
    }
    fn eoa_sig(msg: &[u8]) -> String {
        let d = personal_sign_digest(msg);
        let (sig, recid) = key().sign_prehash_recoverable(&d);
        let mut b = sig.to_bytes().to_vec();
        b.push(if recid.is_y_odd() { 28 } else { 27 });
        hex::encode(b)
    }

    #[test]
    fn eoa_verifies_offline_when_no_code() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let rpc = MockRpc::new(vec![Vec::new()], vec![]);
            let v = RpcSignatureVerifier::from_transport(Arc::new(rpc));
            let msg = b"hello world";
            let res = v
                .verify_personal_sign(&addr(), msg, &eoa_sig(msg))
                .await
                .unwrap();
            assert!(res);
        });
    }

    #[test]
    fn eoa_rejects_wrong_account_when_no_code() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let rpc = MockRpc::new(vec![Vec::new()], vec![]);
            let v = RpcSignatureVerifier::from_transport(Arc::new(rpc));
            let msg = b"hello world";
            let other = EvmAddress::from_bytes([1u8; 20]);
            let res = v
                .verify_personal_sign(&other, msg, &eoa_sig(msg))
                .await
                .unwrap();
            assert!(!res);
        });
    }

    #[test]
    fn deployed_account_uses_eip1271() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            // Account has code; isValidSignature returns success magic.
            let magic = [0x16u8, 0x26, 0xba, 0x7e];
            let rpc = MockRpc::new(
                vec![vec![0x60u8; 4]], // nonzero code
                vec![magic.to_vec()],
            );
            let v = RpcSignatureVerifier::from_transport(Arc::new(rpc));
            let msg = b"logged in";
            let res = v
                .verify_personal_sign(&addr(), msg, &eoa_sig(msg))
                .await
                .unwrap();
            assert!(res);
        });
    }

    #[test]
    fn deployed_account_rejects_wrong_return() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let rpc = MockRpc::new(vec![vec![0x60u8; 4]], vec![[0x00u8; 4].to_vec()]);
            let v = RpcSignatureVerifier::from_transport(Arc::new(rpc));
            let msg = b"logged in";
            let res = v
                .verify_personal_sign(&addr(), msg, &eoa_sig(msg))
                .await
                .unwrap();
            assert!(!res);
        });
    }

    #[test]
    fn counterfactual_requires_validator() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let mut wrapped = vec![0x30u8; 40];
            wrapped.extend_from_slice(&crate::erc6492::ERC6492_DETECTION_SUFFIX);
            let rpc = MockRpc::new(vec![], vec![]);
            let v = RpcSignatureVerifier::from_transport(Arc::new(rpc));
            let res = v
                .verify_personal_sign(&addr(), b"hi", &hex::encode(&wrapped))
                .await;
            assert!(matches!(res, Err(EvmAuthError::Rpc(_))));
        });
    }

    #[test]
    fn counterfactual_through_validator_singleton() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let mut wrapped = vec![0x30u8; 40];
            wrapped.extend_from_slice(&crate::erc6492::ERC6492_DETECTION_SUFFIX);
            let rpc = MockRpc::new(vec![], vec![[0x01u8].to_vec()]);
            let v = RpcSignatureVerifier::from_transport(Arc::new(rpc))
                .with_erc6492_validator(EvmAddress::from_bytes([0xfeu8; 20]));
            let res = v
                .verify_personal_sign(&addr(), b"hi", &hex::encode(&wrapped))
                .await
                .unwrap();
            assert!(res);
        });
    }

    #[test]
    fn validator_bool_accepts_only_the_two_valid_shapes() {
        let mut word = [0u8; 32];
        assert!(!parse_bool_return(&[]).unwrap(), "no return data is false");
        assert!(!parse_bool_return(&[0]).unwrap());
        assert!(parse_bool_return(&[1]).unwrap());
        // A standard ABI bool: 31 zero bytes then the value.
        assert!(!parse_bool_return(&word).unwrap());
        word[31] = 1;
        assert!(
            parse_bool_return(&word).unwrap(),
            "an ABI `true` must read as true"
        );
    }

    #[test]
    fn validator_bool_rejects_everything_else() {
        assert!(parse_bool_return(&[2]).is_err());
        assert!(parse_bool_return(&[1, 0]).is_err());
        // Starts with 0x01 but is not an ABI bool: must not read as true.
        let mut word = [0u8; 32];
        word[0] = 1;
        assert!(parse_bool_return(&word).is_err());
        // Nonzero padding, or a value other than 0/1.
        word = [0u8; 32];
        word[30] = 1;
        assert!(parse_bool_return(&word).is_err());
        word = [0u8; 32];
        word[31] = 2;
        assert!(parse_bool_return(&word).is_err());
        assert!(parse_bool_return(&[0u8; 33]).is_err());
    }
    /// Serves one JSON-RPC answer on a local port and hands back the request body it saw.
    async fn one_shot_node(result: &str) -> (String, tokio::task::JoinHandle<String>) {
        one_shot_json(&format!("\"{result}\"")).await
    }

    /// Like `one_shot_node`, but the result is raw JSON (an object, `null`, `false`).
    async fn one_shot_json(result: &str) -> (String, tokio::task::JoinHandle<String>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let reply = format!(r#"{{"jsonrpc":"2.0","id":1,"result":{result}}}"#);
        let handle = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let mut buf = [0u8; 4096];
            let body = loop {
                let n = socket.read(&mut buf).await.unwrap();
                seen.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&seen).to_string();
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let want = head
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap())
                        })
                        .unwrap_or(0);
                    if body.len() >= want {
                        break body.to_string();
                    }
                }
            };
            let response = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
                reply.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
            body
        });
        (url, handle)
    }

    const HASH: &str = "0x00000000000000000000000000000000000000000000000000000000000000ab";

    fn block_json(number: &str, timestamp: &str, hash: &str) -> String {
        format!(
            r#"{{"number":"{number}","timestamp":"{timestamp}","hash":"{hash}","extra":"ignored"}}"#
        )
    }

    #[tokio::test]
    async fn eth_call_at_sends_the_block_tag() {
        let (url, seen) = one_shot_node("0x01").await;
        let rpc = HttpJsonRpc::new(&url);
        let out = rpc.eth_call_at(&addr(), &[0xaa], "safe").await.unwrap();
        assert_eq!(out, vec![1]);
        let body: Value = serde_json::from_str(&seen.await.unwrap()).unwrap();
        assert_eq!(body["method"], "eth_call");
        assert_eq!(body["params"][1], "safe");
        assert_eq!(body["params"][0]["data"], "0xaa");
    }

    #[tokio::test]
    async fn eth_call_still_reads_latest() {
        let (url, seen) = one_shot_node("0x").await;
        let rpc = HttpJsonRpc::new(&url);
        rpc.eth_call(&addr(), &[1]).await.unwrap();
        let body: Value = serde_json::from_str(&seen.await.unwrap()).unwrap();
        assert_eq!(body["params"][1], "latest");
    }

    #[tokio::test]
    async fn eth_call_at_refuses_a_bad_block_selector() {
        // No node is listening: a refusal must happen before any request is made.
        let rpc = HttpJsonRpc::new("http://127.0.0.1:1");
        for bad in [
            "",
            "tip",
            "0x",
            "12",
            "0xzz",
            "latest\"]",
            "0x11111111111111111",
        ] {
            let err = rpc.eth_call_at(&addr(), &[], bad).await.unwrap_err();
            assert!(
                err.to_string().contains("bad block selector"),
                "{bad}: {err}"
            );
        }
        assert!(block_param("0x1f").is_some());
        assert!(block_param("finalized").is_some());
    }

    #[tokio::test]
    async fn a_transport_error_does_not_name_the_node_address() {
        // Nothing listens on port 1; the key in the path stands for a hosted node's API key.
        let rpc = HttpJsonRpc::new("http://127.0.0.1:1/v2/SECRETKEY");
        let err = rpc.eth_call_at(&addr(), &[], "safe").await.unwrap_err();
        let text = err.to_string();
        assert!(text.contains("transport"), "{text}");
        assert!(
            !text.contains("SECRETKEY") && !text.contains("127.0.0.1"),
            "{text}"
        );
    }

    #[tokio::test]
    async fn default_eth_call_at_falls_back_to_eth_call() {
        let rpc = MockRpc::new(vec![], vec![vec![7]]);
        let out = rpc.eth_call_at(&addr(), &[], "safe").await.unwrap();
        assert_eq!(out, vec![7]);
    }

    #[tokio::test]
    async fn eth_call_at_sends_a_block_hash_as_an_eip_1898_object() {
        let (url, seen) = one_shot_node("0x01").await;
        let rpc = HttpJsonRpc::new(&url);
        let out = rpc.eth_call_at(&addr(), &[0xaa], HASH).await.unwrap();
        assert_eq!(out, vec![1]);
        let body: Value = serde_json::from_str(&seen.await.unwrap()).unwrap();
        assert_eq!(body["params"][1]["blockHash"], HASH);
        assert_eq!(body["params"][1]["requireCanonical"], true);
        assert!(body["params"][1].get("blockNumber").is_none());
    }

    #[tokio::test]
    async fn a_number_still_goes_out_as_a_string_and_a_bad_hash_is_refused_before_any_request() {
        let (url, seen) = one_shot_node("0x").await;
        let rpc = HttpJsonRpc::new(&url);
        rpc.eth_call_at(&addr(), &[], "0x1f").await.unwrap();
        let body: Value = serde_json::from_str(&seen.await.unwrap()).unwrap();
        assert_eq!(body["params"][1], "0x1f");
        // No node listens here: each of these must be refused before a request is made.
        let rpc = HttpJsonRpc::new("http://127.0.0.1:1");
        for bad in [
            // 63 and 65 hex digits, a non-hex digit, and the object text itself.
            "0x0000000000000000000000000000000000000000000000000000000000000ab",
            "0x000000000000000000000000000000000000000000000000000000000000000ab",
            "0xz0000000000000000000000000000000000000000000000000000000000000ab",
            "{\"blockHash\":\"0x00\"}",
        ] {
            let err = rpc.eth_call_at(&addr(), &[], bad).await.unwrap_err();
            assert!(
                err.to_string().contains("bad block selector"),
                "{bad}: {err}"
            );
        }
        assert!(block_param(HASH).is_some());
        assert!(
            block_param(&HASH[..65]).is_none(),
            "63 hex digits is not a hash"
        );
    }

    #[tokio::test]
    async fn eth_block_reads_number_time_and_hash() {
        let (url, seen) = one_shot_json(&block_json("0x10", "0x6553f100", HASH)).await;
        let rpc = HttpJsonRpc::new(&url);
        let head = rpc.eth_block("latest").await.unwrap();
        assert_eq!(
            head,
            BlockHead {
                number: 16,
                timestamp: 0x6553_f100,
                hash: HASH.to_string()
            }
        );
        let body: Value = serde_json::from_str(&seen.await.unwrap()).unwrap();
        assert_eq!(body["method"], "eth_getBlockByNumber");
        assert_eq!(body["params"][0], "latest");
        assert_eq!(
            body["params"][1], false,
            "only the header, not the transactions"
        );
    }

    #[tokio::test]
    async fn eth_block_refuses_every_malformed_answer() {
        let short = "0x00ab";
        let cases = [
            ("null", "a block that does not exist"),
            (r#"{"number":"0x1","timestamp":"0x1"}"#, "no hash"),
            (
                &format!(r#"{{"timestamp":"0x1","hash":"{HASH}"}}"#),
                "no number",
            ),
            (
                &format!(r#"{{"number":"0x1","hash":"{HASH}"}}"#),
                "no timestamp",
            ),
            (&block_json("0x1", "0x1", short), "a short hash"),
            (&block_json("0x1", "0x1", "0xzz"), "a hash that is not hex"),
            (&block_json("1", "0x1", HASH), "a number with no 0x"),
            (&block_json("0x1", "0xzz", HASH), "a time that is not hex"),
            (&block_json("0x", "0x1", HASH), "an empty number"),
            (
                &block_json("0x11111111111111111", "0x1", HASH),
                "a number of 17 digits",
            ),
            (
                &format!(r#"{{"number":1,"timestamp":"0x1","hash":"{HASH}"}}"#),
                "a number that is a JSON number",
            ),
            (
                &format!(r#"{{"number":null,"timestamp":"0x1","hash":"{HASH}"}}"#),
                "a null number",
            ),
        ];
        for (reply, what) in cases {
            let (url, _seen) = one_shot_json(reply).await;
            let rpc = HttpJsonRpc::new(&url);
            assert!(
                rpc.eth_block("latest").await.is_err(),
                "{what} must be an error"
            );
        }
    }

    #[tokio::test]
    async fn eth_block_takes_a_tag_or_a_number_and_nothing_else_and_asks_no_node_first() {
        let rpc = HttpJsonRpc::new("http://127.0.0.1:1");
        for bad in ["", "tip", "0x", "12", HASH, "latest\"]"] {
            let err = rpc.eth_block(bad).await.unwrap_err();
            assert!(
                err.to_string().contains("bad block selector"),
                "{bad}: {err}"
            );
        }
    }

    #[tokio::test]
    async fn eth_syncing_is_false_or_an_object_and_nothing_else() {
        for (reply, want) in [
            ("false", Some(false)),
            (r#"{"currentBlock":"0x1"}"#, Some(true)),
        ] {
            let (url, seen) = one_shot_json(reply).await;
            let rpc = HttpJsonRpc::new(&url);
            assert_eq!(rpc.eth_syncing().await.ok(), want, "{reply}");
            let body: Value = serde_json::from_str(&seen.await.unwrap()).unwrap();
            assert_eq!(body["method"], "eth_syncing");
        }
        for reply in ["true", "null", r#""false""#, "0"] {
            let (url, _seen) = one_shot_json(reply).await;
            let rpc = HttpJsonRpc::new(&url);
            assert!(rpc.eth_syncing().await.is_err(), "{reply} must be an error");
        }
    }

    #[tokio::test]
    async fn a_transport_that_cannot_read_blocks_says_so_instead_of_guessing() {
        let rpc = MockRpc::new(vec![], vec![]);
        assert!(rpc.eth_block("latest").await.is_err());
        assert!(rpc.eth_syncing().await.is_err());
    }
}
