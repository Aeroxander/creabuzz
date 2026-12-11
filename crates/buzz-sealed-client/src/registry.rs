//! `OperatorBond`: the on-chain registry of bonded key server operators.
//!
//! With a registry, clients no longer need a hand-configured operator list:
//! new posts are sealed to `activeOperators()`, and unlocking finds each
//! server named in a post's header through `operatorOf(serviceId)`. A key
//! server is only used if the key it serves is the one it registered.

use buzz_evm_auth::EvmAddress;
use buzz_sealed::evm::{g2_from_eip2537, G1_LENGTH};
use buzz_sealed::{ObjectID, PublicKey};
use futures_util::future::join_all;
use k256::ecdsa::SigningKey;

use crate::evm::EvmRpc;
use crate::keys::{load_key_server, KeyServer};
use crate::paywall::{decode_address, decode_bool, decode_uint, selector};
use crate::ClientError;

/// One registry entry.
#[derive(Debug, Clone)]
pub struct RegisteredOperator {
    /// Operator account.
    pub address: EvmAddress,
    /// Seal service id.
    pub service_id: ObjectID,
    /// Key server base URL.
    pub url: String,
    /// Registered IBE master public key.
    pub public_key: PublicKey,
    /// Bonded stake, in the stake token's base units (saturates at `u128::MAX`).
    pub stake: u128,
    /// Unix time the stake can be withdrawn; 0 while bonded.
    pub exit_at: u64,
    /// Whether the operator was slashed.
    pub slashed: bool,
}

/// Read and write access to one `OperatorBond` contract.
#[derive(Clone)]
pub struct Registry {
    rpc: EvmRpc,
    address: EvmAddress,
}

fn word(ret: &[u8], offset: usize, what: &str) -> Result<[u8; 32], ClientError> {
    ret.get(offset..offset + 32)
        .and_then(|w| w.try_into().ok())
        .ok_or_else(|| ClientError::Rpc(format!("{what}: short return data")))
}

fn small(ret: &[u8], offset: usize, what: &str) -> Result<usize, ClientError> {
    let w = word(ret, offset, what)?;
    if w[..24].iter().any(|b| *b != 0) {
        return Err(ClientError::Rpc(format!("{what}: offset out of range")));
    }
    let mut b = [0u8; 8];
    b.copy_from_slice(&w[24..]);
    usize::try_from(u64::from_be_bytes(b))
        .map_err(|_| ClientError::Rpc(format!("{what}: offset out of range")))
}

/// Reads ABI `bytes`/`string` whose head word sits at `head` within a tuple starting at `base`.
fn dynamic_bytes(ret: &[u8], base: usize, head: usize, what: &str) -> Result<Vec<u8>, ClientError> {
    let start = base
        .checked_add(small(ret, base + head, what)?)
        .ok_or_else(|| ClientError::Rpc(format!("{what}: offset out of range")))?;
    let len = small(ret, start, what)?;
    ret.get(start + 32..start + 32 + len)
        .map(<[u8]>::to_vec)
        .ok_or_else(|| ClientError::Rpc(format!("{what}: short return data")))
}

/// Decodes `getOperator(address)`'s return: a single dynamic tuple
/// `(bytes32, string, bytes, uint256, uint64, bool)`.
pub fn decode_operator(address: EvmAddress, ret: &[u8]) -> Result<RegisteredOperator, ClientError> {
    const WHAT: &str = "getOperator";
    let base = small(ret, 0, WHAT)?;
    let service_id = ObjectID::new(word(ret, base, WHAT)?);
    let url = String::from_utf8(dynamic_bytes(ret, base, 32, WHAT)?)
        .map_err(|_| ClientError::Rpc(format!("{WHAT}: url is not UTF-8")))?;
    let mpk = dynamic_bytes(ret, base, 64, WHAT)?;
    if mpk.is_empty() {
        return Err(ClientError::KeyServer(format!(
            "{} is not a registered operator",
            address.to_hex()
        )));
    }
    let public_key = g2_from_eip2537(&mpk)?;
    let tail = &ret[base..];
    let stake = decode_uint(tail, 3, WHAT)?;
    let exit_at = u64::try_from(decode_uint(tail, 4, WHAT)?)
        .map_err(|_| ClientError::Rpc(format!("{WHAT}: exitAt out of range")))?;
    let slashed = decode_bool(&tail[160..], WHAT)?;
    Ok(RegisteredOperator {
        address,
        service_id,
        url: url.trim_end_matches('/').to_string(),
        public_key,
        stake,
        exit_at,
        slashed,
    })
}

/// Decodes an `address[]` return.
pub fn decode_address_array(ret: &[u8], what: &str) -> Result<Vec<EvmAddress>, ClientError> {
    let start = small(ret, 0, what)?;
    let len = small(ret, start, what)?;
    let body = ret
        .get(start + 32..)
        .ok_or_else(|| ClientError::Rpc(format!("{what}: short return data")))?;
    (0..len).map(|i| decode_address(body, i, what)).collect()
}

/// `slashEarlyRelease(address operator, bytes32 contentId, bytes userSecretKey)`.
pub fn slash_calldata(
    operator: &EvmAddress,
    content_id: &[u8; 32],
    user_secret_key: &[u8; G1_LENGTH],
) -> Vec<u8> {
    let mut out = selector("slashEarlyRelease(address,bytes32,bytes)").to_vec();
    let mut w = [0u8; 32];
    w[12..].copy_from_slice(operator.as_bytes());
    out.extend_from_slice(&w);
    out.extend_from_slice(content_id);
    let mut offset = [0u8; 32];
    offset[31] = 0x60;
    out.extend_from_slice(&offset);
    let mut len = [0u8; 32];
    len[31] = G1_LENGTH as u8;
    out.extend_from_slice(&len);
    out.extend_from_slice(user_secret_key);
    out
}

impl Registry {
    /// A registry at `address`, read through `rpc`.
    pub fn new(rpc: EvmRpc, address: EvmAddress) -> Self {
        Self { rpc, address }
    }

    /// Contract address.
    pub fn address(&self) -> &EvmAddress {
        &self.address
    }

    /// Operators new posts may be sealed to.
    pub async fn active_operators(&self) -> Result<Vec<EvmAddress>, ClientError> {
        let ret = self
            .rpc
            .call_at(&self.address, &selector("activeOperators()"), "latest")
            .await?;
        decode_address_array(&ret, "activeOperators")
    }

    /// One operator's entry.
    pub async fn operator(&self, address: &EvmAddress) -> Result<RegisteredOperator, ClientError> {
        let mut data = selector("getOperator(address)").to_vec();
        let mut w = [0u8; 32];
        w[12..].copy_from_slice(address.as_bytes());
        data.extend_from_slice(&w);
        let ret = self.rpc.call_at(&self.address, &data, "latest").await?;
        decode_operator(*address, &ret)
    }

    /// The operator registered under `service_id`, if any.
    pub async fn operator_by_service_id(
        &self,
        service_id: &ObjectID,
    ) -> Result<Option<RegisteredOperator>, ClientError> {
        let mut data = selector("operatorOf(bytes32)").to_vec();
        data.extend_from_slice(service_id.inner());
        let ret = self.rpc.call_at(&self.address, &data, "latest").await?;
        let address = decode_address(&ret, 0, "operatorOf")?;
        if address.as_bytes() == &[0u8; 20] {
            return Ok(None);
        }
        self.operator(&address).await.map(Some)
    }

    /// Key servers of every active operator that answers with the key it
    /// registered. Returns the servers and one message per operator skipped.
    pub async fn active_key_servers(
        &self,
        http: &reqwest::Client,
    ) -> Result<(Vec<KeyServer>, Vec<String>), ClientError> {
        let mut entries = Vec::new();
        for address in self.active_operators().await? {
            entries.push(self.operator(&address).await?);
        }
        Ok(check_servers(http, &entries).await)
    }

    /// Key servers for the service ids in a post's header, resolved through
    /// the registry. Ids the registry does not know are reported, not fatal:
    /// any `threshold` of them is enough to unlock.
    pub async fn key_servers_for(
        &self,
        http: &reqwest::Client,
        service_ids: &[ObjectID],
    ) -> Result<(Vec<KeyServer>, Vec<String>), ClientError> {
        let mut entries = Vec::new();
        let mut failures = Vec::new();
        for id in service_ids {
            match self.operator_by_service_id(id).await? {
                Some(op) => entries.push(op),
                None => failures.push(format!("{id}: not in the operator registry")),
            }
        }
        let (servers, mut more) = check_servers(http, &entries).await;
        failures.append(&mut more);
        Ok((servers, failures))
    }

    /// Sends `slashEarlyRelease` from `key`. Returns the transaction hash.
    pub async fn slash_early_release(
        &self,
        key: &SigningKey,
        chain_id: u64,
        operator: &EvmAddress,
        content_id: &[u8; 32],
        user_secret_key: &[u8; G1_LENGTH],
    ) -> Result<String, ClientError> {
        let data = slash_calldata(operator, content_id, user_secret_key);
        self.rpc.send_call(key, chain_id, &self.address, data).await
    }
}

/// Loads each operator's key server and keeps those serving the registered
/// key under the registered service id.
async fn check_servers(
    http: &reqwest::Client,
    entries: &[RegisteredOperator],
) -> (Vec<KeyServer>, Vec<String>) {
    let loaded = join_all(entries.iter().map(|e| load_key_server(http, &e.url))).await;
    let mut servers = Vec::new();
    let mut failures = Vec::new();
    for (entry, result) in entries.iter().zip(loaded) {
        match result {
            Ok(s) if s.id == entry.service_id && s.public_key == entry.public_key => {
                servers.push(s)
            }
            Ok(_) => failures.push(format!(
                "{}: serves a different key than it registered",
                entry.url
            )),
            Err(e) => failures.push(e.to_string()),
        }
    }
    (servers, failures)
}

#[cfg(test)]
mod tests {
    use super::*;
    use buzz_sealed::evm::g2_to_eip2537;
    use buzz_sealed::seal::ibe;

    fn pad32(b: &[u8]) -> Vec<u8> {
        let mut v = b.to_vec();
        v.resize(b.len().div_ceil(32) * 32, 0);
        v
    }

    fn uint(v: u64) -> [u8; 32] {
        let mut w = [0u8; 32];
        w[24..].copy_from_slice(&v.to_be_bytes());
        w
    }

    /// ABI encoding of `getOperator` as solc returns it.
    fn encode_operator(url: &str, mpk: &[u8], stake: u64, exit_at: u64, slashed: bool) -> Vec<u8> {
        let mut out = uint(0x20).to_vec();
        out.extend_from_slice(&[7u8; 32]);
        let url_off = 6 * 32;
        let mpk_off = url_off + 32 + pad32(url.as_bytes()).len();
        out.extend_from_slice(&uint(url_off as u64));
        out.extend_from_slice(&uint(mpk_off as u64));
        out.extend_from_slice(&uint(stake));
        out.extend_from_slice(&uint(exit_at));
        out.extend_from_slice(&uint(u64::from(slashed)));
        out.extend_from_slice(&uint(url.len() as u64));
        out.extend_from_slice(&pad32(url.as_bytes()));
        out.extend_from_slice(&uint(mpk.len() as u64));
        out.extend_from_slice(&pad32(mpk));
        out
    }

    #[test]
    fn decodes_get_operator() {
        let (_, pk) = ibe::generate_key_pair(&mut rand::thread_rng());
        let mpk = g2_to_eip2537(&pk).expect("mpk");
        let addr = EvmAddress::from_bytes([1; 20]);
        let ret = encode_operator("https://keys.example.com/", &mpk, 5_000, 99, true);
        let op = decode_operator(addr, &ret).expect("decode");
        assert_eq!(op.service_id, ObjectID::new([7; 32]));
        assert_eq!(op.url, "https://keys.example.com");
        assert_eq!(op.public_key, pk);
        assert_eq!((op.stake, op.exit_at, op.slashed), (5_000, 99, true));

        let empty = encode_operator("", &[], 0, 0, false);
        assert!(decode_operator(addr, &empty).is_err(), "unregistered");
        assert!(
            decode_operator(addr, &ret[..ret.len() - 40]).is_err(),
            "truncated"
        );
    }

    #[test]
    fn decodes_address_array() {
        let mut ret = uint(0x20).to_vec();
        ret.extend_from_slice(&uint(2));
        for b in [3u8, 4] {
            let mut w = [0u8; 32];
            w[12..].copy_from_slice(&[b; 20]);
            ret.extend_from_slice(&w);
        }
        let list = decode_address_array(&ret, "t").expect("decode");
        assert_eq!(
            list,
            vec![
                EvmAddress::from_bytes([3; 20]),
                EvmAddress::from_bytes([4; 20])
            ]
        );
        assert!(decode_address_array(&ret[..90], "t").is_err());
    }

    #[test]
    fn slash_calldata_layout() {
        let data = slash_calldata(&EvmAddress::from_bytes([9; 20]), &[0x42; 32], &[0xaa; 128]);
        assert_eq!(data.len(), 4 + 32 * 4 + 128);
        assert_eq!(
            &data[..4],
            &selector("slashEarlyRelease(address,bytes32,bytes)")
        );
        assert_eq!(data[4 + 31], 9);
        assert_eq!(data[4 + 64 + 31], 0x60);
        assert_eq!(data[4 + 96 + 31], 128);
        assert_eq!(&data[4 + 128..], &[0xaa; 128]);
    }
}
