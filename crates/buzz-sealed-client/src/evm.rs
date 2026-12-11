//! Just enough Ethereum to pay a paywall: RLP, signed EIP-1559 transactions
//! and a JSON-RPC client.
//!
//! The desktop account is a ZeroDev Kernel account under EIP-7702, so its
//! address is the owner EOA's and the owner key can send ordinary
//! transactions. Batching `approve` and `buy` into one user operation with a
//! paymaster is a later optimisation; two plain transactions work today on
//! any chain and any RPC.

use std::time::Duration;

use buzz_evm_auth::EvmAddress;
use k256::ecdsa::SigningKey;
use serde_json::{json, Value};

use crate::{keccak256, ClientError};

// ── RLP ─────────────────────────────────────────────────────────────────────

/// An RLP item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Rlp {
    /// A byte string.
    Bytes(Vec<u8>),
    /// A list of items.
    List(Vec<Rlp>),
}

impl Rlp {
    /// A big-endian integer with leading zeros stripped (zero is empty).
    pub fn uint(value: u128) -> Self {
        let bytes = value.to_be_bytes();
        let start = bytes.iter().position(|b| *b != 0).unwrap_or(bytes.len());
        Rlp::Bytes(bytes[start..].to_vec())
    }

    /// A 256-bit big-endian integer with leading zeros stripped.
    pub fn uint256(value: &[u8; 32]) -> Self {
        let start = value.iter().position(|b| *b != 0).unwrap_or(32);
        Rlp::Bytes(value[start..].to_vec())
    }

    /// Encodes this item.
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::new();
        self.encode_into(&mut out);
        out
    }

    fn encode_into(&self, out: &mut Vec<u8>) {
        match self {
            Rlp::Bytes(b) if b.len() == 1 && b[0] < 0x80 => out.push(b[0]),
            Rlp::Bytes(b) => {
                encode_len(b.len(), 0x80, out);
                out.extend_from_slice(b);
            }
            Rlp::List(items) => {
                let mut body = Vec::new();
                for item in items {
                    item.encode_into(&mut body);
                }
                encode_len(body.len(), 0xc0, out);
                out.extend_from_slice(&body);
            }
        }
    }
}

fn encode_len(len: usize, offset: u8, out: &mut Vec<u8>) {
    if len < 56 {
        out.push(offset + len as u8);
    } else {
        let bytes = (len as u64).to_be_bytes();
        let start = bytes.iter().position(|b| *b != 0).unwrap_or(7);
        let len_bytes = &bytes[start..];
        out.push(offset + 55 + len_bytes.len() as u8);
        out.extend_from_slice(len_bytes);
    }
}

// ── EIP-1559 transactions ───────────────────────────────────────────────────

/// An unsigned EIP-1559 (type 2) transaction with an empty access list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Eip1559Tx {
    /// EIP-155 chain id.
    pub chain_id: u64,
    /// Sender nonce.
    pub nonce: u64,
    /// Priority fee per gas, in wei.
    pub max_priority_fee_per_gas: u128,
    /// Maximum total fee per gas, in wei.
    pub max_fee_per_gas: u128,
    /// Gas limit.
    pub gas_limit: u64,
    /// Recipient.
    pub to: EvmAddress,
    /// Value in wei.
    pub value: u128,
    /// Calldata.
    pub data: Vec<u8>,
}

impl Eip1559Tx {
    fn fields(&self) -> Vec<Rlp> {
        vec![
            Rlp::uint(self.chain_id as u128),
            Rlp::uint(self.nonce as u128),
            Rlp::uint(self.max_priority_fee_per_gas),
            Rlp::uint(self.max_fee_per_gas),
            Rlp::uint(self.gas_limit as u128),
            Rlp::Bytes(self.to.as_bytes().to_vec()),
            Rlp::uint(self.value),
            Rlp::Bytes(self.data.clone()),
            Rlp::List(Vec::new()),
        ]
    }

    /// The hash the sender signs: `keccak256(0x02 || rlp(fields))`.
    pub fn signing_hash(&self) -> [u8; 32] {
        let mut payload = vec![0x02];
        payload.extend(Rlp::List(self.fields()).encode());
        keccak256(&payload)
    }

    /// Signs the transaction and returns the raw bytes for
    /// `eth_sendRawTransaction`.
    pub fn sign(&self, key: &SigningKey) -> Result<Vec<u8>, ClientError> {
        let (sig, recid) = key
            .sign_prehash_recoverable(&self.signing_hash())
            .map_err(|e| ClientError::Signing(e.to_string()))?;
        let bytes = sig.to_bytes();
        let mut r = [0u8; 32];
        let mut s = [0u8; 32];
        r.copy_from_slice(&bytes[..32]);
        s.copy_from_slice(&bytes[32..]);
        let mut fields = self.fields();
        fields.push(Rlp::uint(u128::from(recid.is_y_odd())));
        fields.push(Rlp::uint256(&r));
        fields.push(Rlp::uint256(&s));
        let mut raw = vec![0x02];
        raw.extend(Rlp::List(fields).encode());
        Ok(raw)
    }
}

// ── JSON-RPC ────────────────────────────────────────────────────────────────

/// A transaction receipt, reduced to what callers check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Receipt {
    /// Transaction hash, `0x` hex.
    pub tx_hash: String,
    /// Whether the transaction succeeded.
    pub success: bool,
    /// Block it was included in.
    pub block_number: u64,
}

/// A small Ethereum JSON-RPC client.
#[derive(Clone)]
pub struct EvmRpc {
    http: reqwest::Client,
    url: String,
    /// How often [`EvmRpc::wait_for_receipt`] and friends poll.
    pub poll_interval: Duration,
}

fn parse_quantity(v: &Value, what: &str) -> Result<u128, ClientError> {
    let s = v
        .as_str()
        .ok_or_else(|| ClientError::Rpc(format!("{what}: expected a hex string")))?;
    let digits = s.strip_prefix("0x").unwrap_or(s);
    if digits.is_empty() {
        return Ok(0);
    }
    u128::from_str_radix(digits, 16).map_err(|e| ClientError::Rpc(format!("{what}: {e}")))
}

fn parse_data(v: &Value, what: &str) -> Result<Vec<u8>, ClientError> {
    let s = v
        .as_str()
        .ok_or_else(|| ClientError::Rpc(format!("{what}: expected a hex string")))?;
    hex::decode(s.strip_prefix("0x").unwrap_or(s))
        .map_err(|e| ClientError::Rpc(format!("{what}: {e}")))
}

fn quantity(v: u128) -> String {
    format!("0x{v:x}")
}

impl EvmRpc {
    /// A client for the node at `url`.
    pub fn new(url: &str) -> Self {
        Self {
            http: reqwest::Client::new(),
            url: url.to_string(),
            poll_interval: Duration::from_secs(2),
        }
    }

    async fn call(&self, method: &str, params: Value) -> Result<Value, ClientError> {
        let body: Value = self
            .http
            .post(&self.url)
            .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }))
            .send()
            .await
            .map_err(|e| ClientError::Rpc(format!("{method}: {e}")))?
            .json()
            .await
            .map_err(|e| ClientError::Rpc(format!("{method}: bad response: {e}")))?;
        if let Some(err) = body.get("error") {
            let message = err
                .get("message")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| err.to_string());
            return Err(ClientError::Rpc(format!("{method}: {message}")));
        }
        body.get("result")
            .cloned()
            .ok_or_else(|| ClientError::Rpc(format!("{method}: missing result")))
    }

    /// `eth_chainId`.
    pub async fn chain_id(&self) -> Result<u64, ClientError> {
        let v = self.call("eth_chainId", json!([])).await?;
        Ok(parse_quantity(&v, "eth_chainId")? as u64)
    }

    /// `eth_call` against `to` at a block tag (`latest`, `safe`, `finalized`).
    pub async fn call_at(
        &self,
        to: &EvmAddress,
        data: &[u8],
        block: &str,
    ) -> Result<Vec<u8>, ClientError> {
        let tx = json!({ "to": to.to_hex(), "data": format!("0x{}", hex::encode(data)) });
        let v = self.call("eth_call", json!([tx, block])).await?;
        parse_data(&v, "eth_call")
    }

    /// Pending nonce of `address`.
    pub async fn nonce(&self, address: &EvmAddress) -> Result<u64, ClientError> {
        let v = self
            .call(
                "eth_getTransactionCount",
                json!([address.to_hex(), "pending"]),
            )
            .await?;
        Ok(parse_quantity(&v, "eth_getTransactionCount")? as u64)
    }

    /// `(max_priority_fee_per_gas, max_fee_per_gas)`: the node's tip
    /// suggestion and twice the latest base fee plus that tip.
    pub async fn fees(&self) -> Result<(u128, u128), ClientError> {
        let tip = match self.call("eth_maxPriorityFeePerGas", json!([])).await {
            Ok(v) => parse_quantity(&v, "eth_maxPriorityFeePerGas")?,
            // Some nodes lack it; 0.001 gwei is plenty on Base.
            Err(_) => 1_000_000,
        };
        let block = self
            .call("eth_getBlockByNumber", json!(["latest", false]))
            .await?;
        let base = block
            .get("baseFeePerGas")
            .map(|v| parse_quantity(v, "baseFeePerGas"))
            .transpose()?
            .unwrap_or(0);
        Ok((tip, base.saturating_mul(2).saturating_add(tip)))
    }

    /// `eth_estimateGas` for a call from `from`.
    pub async fn estimate_gas(
        &self,
        from: &EvmAddress,
        to: &EvmAddress,
        data: &[u8],
    ) -> Result<u64, ClientError> {
        let tx = json!({
            "from": from.to_hex(),
            "to": to.to_hex(),
            "data": format!("0x{}", hex::encode(data)),
        });
        let v = self.call("eth_estimateGas", json!([tx])).await?;
        Ok(parse_quantity(&v, "eth_estimateGas")? as u64)
    }

    /// `eth_sendRawTransaction`; returns the transaction hash.
    pub async fn send_raw(&self, raw: &[u8]) -> Result<String, ClientError> {
        let v = self
            .call(
                "eth_sendRawTransaction",
                json!([format!("0x{}", hex::encode(raw))]),
            )
            .await?;
        v.as_str()
            .map(str::to_string)
            .ok_or_else(|| ClientError::Rpc("eth_sendRawTransaction: no hash".into()))
    }

    /// The receipt of `tx_hash`, if mined.
    pub async fn receipt(&self, tx_hash: &str) -> Result<Option<Receipt>, ClientError> {
        let v = self
            .call("eth_getTransactionReceipt", json!([tx_hash]))
            .await?;
        if v.is_null() {
            return Ok(None);
        }
        let status = v
            .get("status")
            .map(|s| parse_quantity(s, "status"))
            .transpose()?
            .unwrap_or(0);
        let block_number = v
            .get("blockNumber")
            .map(|s| parse_quantity(s, "blockNumber"))
            .transpose()?
            .unwrap_or(0) as u64;
        Ok(Some(Receipt {
            tx_hash: tx_hash.to_string(),
            success: status == 1,
            block_number,
        }))
    }

    /// Polls until `tx_hash` is mined or `timeout` passes.
    pub async fn wait_for_receipt(
        &self,
        tx_hash: &str,
        timeout: Duration,
    ) -> Result<Receipt, ClientError> {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            if let Some(receipt) = self.receipt(tx_hash).await? {
                return Ok(receipt);
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(ClientError::Timeout(format!("transaction {tx_hash}")));
            }
            tokio::time::sleep(self.poll_interval).await;
        }
    }

    /// Fills in nonce, fees and gas, signs with `key` and sends a call to
    /// `to`. Returns the transaction hash.
    pub async fn send_call(
        &self,
        key: &SigningKey,
        chain_id: u64,
        to: &EvmAddress,
        data: Vec<u8>,
    ) -> Result<String, ClientError> {
        let from = EvmAddress::from_verifying_key(key.verifying_key());
        let nonce = self.nonce(&from).await?;
        let (tip, max_fee) = self.fees().await?;
        let estimate = self.estimate_gas(&from, to, &data).await?;
        let tx = Eip1559Tx {
            chain_id,
            nonce,
            max_priority_fee_per_gas: tip,
            max_fee_per_gas: max_fee,
            // 20% headroom over the estimate.
            gas_limit: estimate.saturating_add(estimate / 5),
            to: *to,
            value: 0,
            data,
        };
        self.send_raw(&tx.sign(key)?).await
    }
}

/// Encodes a quantity as JSON-RPC hex (exported for tests and mocks).
pub fn to_quantity(v: u128) -> String {
    quantity(v)
}

#[cfg(test)]
mod tests {
    use super::*;
    use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};

    #[test]
    fn rlp_matches_spec_examples() {
        // Examples from the Ethereum RLP spec.
        assert_eq!(
            Rlp::Bytes(b"dog".to_vec()).encode(),
            hex::decode("83646f67").unwrap()
        );
        assert_eq!(
            Rlp::List(vec![
                Rlp::Bytes(b"cat".to_vec()),
                Rlp::Bytes(b"dog".to_vec())
            ])
            .encode(),
            hex::decode("c88363617483646f67").unwrap()
        );
        assert_eq!(Rlp::Bytes(vec![]).encode(), vec![0x80]);
        assert_eq!(Rlp::List(vec![]).encode(), vec![0xc0]);
        assert_eq!(Rlp::uint(0).encode(), vec![0x80]);
        assert_eq!(Rlp::uint(15).encode(), vec![0x0f]);
        assert_eq!(Rlp::uint(1024).encode(), vec![0x82, 0x04, 0x00]);
        let lorem = b"Lorem ipsum dolor sit amet, consectetur adipisicing elit".to_vec();
        let mut expected = vec![0xb8, 0x38];
        expected.extend(&lorem);
        assert_eq!(Rlp::Bytes(lorem).encode(), expected);
        // [ [], [[]], [ [], [[]] ] ]
        let set = Rlp::List(vec![
            Rlp::List(vec![]),
            Rlp::List(vec![Rlp::List(vec![])]),
            Rlp::List(vec![Rlp::List(vec![]), Rlp::List(vec![Rlp::List(vec![])])]),
        ]);
        assert_eq!(set.encode(), hex::decode("c7c0c1c0c3c0c1c0").unwrap());
    }

    #[test]
    fn signed_tx_recovers_to_sender() {
        let key = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let tx = Eip1559Tx {
            chain_id: 84532,
            nonce: 3,
            max_priority_fee_per_gas: 1_000_000,
            max_fee_per_gas: 2_000_000_000,
            gas_limit: 90_000,
            to: EvmAddress::parse("0x00000000000000000000000000000000000000aa").unwrap(),
            value: 0,
            data: vec![0xde, 0xad],
        };
        let raw = tx.sign(&key).unwrap();
        assert_eq!(raw[0], 0x02);
        // Signing is deterministic (RFC 6979): the raw tx must end with the
        // RLP of this exact (y_parity, r, s), and that signature must recover
        // to the sender over the signing hash.
        let (sig, recid) = key.sign_prehash_recoverable(&tx.signing_hash()).unwrap();
        let bytes = sig.to_bytes();
        let mut r = [0u8; 32];
        let mut s = [0u8; 32];
        r.copy_from_slice(&bytes[..32]);
        s.copy_from_slice(&bytes[32..]);
        let mut tail = Rlp::uint(u128::from(recid.is_y_odd())).encode();
        tail.extend(Rlp::uint256(&r).encode());
        tail.extend(Rlp::uint256(&s).encode());
        assert!(raw.ends_with(&tail));
        let recovered = VerifyingKey::recover_from_prehash(
            &tx.signing_hash(),
            &Signature::from_slice(&bytes).unwrap(),
            RecoveryId::new(recid.is_y_odd(), false),
        )
        .unwrap();
        assert_eq!(&recovered, key.verifying_key());
    }

    #[test]
    fn signed_tx_matches_eth_account() {
        // Reference produced with eth-account 0.13.4 (Python) for the same
        // key and fields.
        let key = SigningKey::from_slice(&[7u8; 32]).unwrap();
        let tx = Eip1559Tx {
            chain_id: 84532,
            nonce: 3,
            max_priority_fee_per_gas: 1_000_000,
            max_fee_per_gas: 2_000_000_000,
            gas_limit: 90_000,
            to: EvmAddress::parse("0x00000000000000000000000000000000000000aa").unwrap(),
            value: 0,
            data: vec![0xde, 0xad],
        };
        assert_eq!(
            hex::encode(tx.sign(&key).unwrap()),
            "02f86f83014a3403830f4240847735940083015f909400000000000000000000000000000000000000aa\
             8082deadc080a07df3bdef54422f907e3fc2d5a1b8e6f89670779cd84fd7540b73047a6114811da007c2\
             d173d88821e59779227189fb2964732416c3525c6b4bb2b3a5f8dfdf0354"
        );
    }

    #[test]
    fn quantities_round_trip() {
        assert_eq!(to_quantity(0), "0x0");
        assert_eq!(parse_quantity(&json!("0x1a"), "q").unwrap(), 26);
        assert_eq!(parse_quantity(&json!("0x"), "q").unwrap(), 0);
        assert!(parse_quantity(&json!(5), "q").is_err());
    }
}
