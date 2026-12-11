//! Calldata and calls for `CreabuzzPaywall` and its ERC-20 token.
//!
//! ABI encoding is done by hand: every argument and return value here is a
//! static type, so each is exactly one 32-byte word.

use std::time::Duration;

use buzz_evm_auth::EvmAddress;
use k256::ecdsa::SigningKey;

use crate::evm::EvmRpc;
use crate::{keccak256, ClientError};

/// The 4-byte selector of a Solidity function signature.
pub fn selector(signature: &str) -> [u8; 4] {
    let h = keccak256(signature.as_bytes());
    [h[0], h[1], h[2], h[3]]
}

fn word_address(a: &EvmAddress) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[12..].copy_from_slice(a.as_bytes());
    w
}

fn word_uint(v: u128) -> [u8; 32] {
    let mut w = [0u8; 32];
    w[16..].copy_from_slice(&v.to_be_bytes());
    w
}

fn encode(signature: &str, words: &[[u8; 32]]) -> Vec<u8> {
    let mut out = selector(signature).to_vec();
    for w in words {
        out.extend_from_slice(w);
    }
    out
}

/// `list(bytes32 salt, uint256 price, address payout)`.
pub fn list_calldata(salt: &[u8; 32], price: u128, payout: &EvmAddress) -> Vec<u8> {
    encode(
        "list(bytes32,uint256,address)",
        &[*salt, word_uint(price), word_address(payout)],
    )
}

/// `buy(bytes32 contentId, address beneficiary, uint256 maxPrice)`.
pub fn buy_calldata(content_id: &[u8; 32], beneficiary: &EvmAddress, max_price: u128) -> Vec<u8> {
    encode(
        "buy(bytes32,address,uint256)",
        &[*content_id, word_address(beneficiary), word_uint(max_price)],
    )
}

/// `grant(bytes32 contentId, address beneficiary)`.
pub fn grant_calldata(content_id: &[u8; 32], beneficiary: &EvmAddress) -> Vec<u8> {
    encode(
        "grant(bytes32,address)",
        &[*content_id, word_address(beneficiary)],
    )
}

/// `hasAccess(address user, bytes32 contentId)`.
pub fn has_access_calldata(user: &EvmAddress, content_id: &[u8; 32]) -> Vec<u8> {
    encode(
        "hasAccess(address,bytes32)",
        &[word_address(user), *content_id],
    )
}

/// `getListing(bytes32 contentId)`.
pub fn get_listing_calldata(content_id: &[u8; 32]) -> Vec<u8> {
    encode("getListing(bytes32)", &[*content_id])
}

/// ERC-20 `approve(address spender, uint256 amount)`.
pub fn approve_calldata(spender: &EvmAddress, amount: u128) -> Vec<u8> {
    encode(
        "approve(address,uint256)",
        &[word_address(spender), word_uint(amount)],
    )
}

/// ERC-20 `allowance(address owner, address spender)`.
pub fn allowance_calldata(owner: &EvmAddress, spender: &EvmAddress) -> Vec<u8> {
    encode(
        "allowance(address,address)",
        &[word_address(owner), word_address(spender)],
    )
}

/// ERC-20 `balanceOf(address)`.
pub fn balance_of_calldata(owner: &EvmAddress) -> Vec<u8> {
    encode("balanceOf(address)", &[word_address(owner)])
}

fn word(ret: &[u8], index: usize, what: &str) -> Result<[u8; 32], ClientError> {
    ret.get(index * 32..(index + 1) * 32)
        .and_then(|w| w.try_into().ok())
        .ok_or_else(|| ClientError::Rpc(format!("{what}: short return data")))
}

/// Decodes a `bool` return.
pub fn decode_bool(ret: &[u8], what: &str) -> Result<bool, ClientError> {
    let w = word(ret, 0, what)?;
    if w[..31].iter().any(|b| *b != 0) || w[31] > 1 {
        return Err(ClientError::Rpc(format!("{what}: not a bool")));
    }
    Ok(w[31] == 1)
}

/// Decodes a `uint256` that must fit in `u128`.
pub fn decode_uint(ret: &[u8], index: usize, what: &str) -> Result<u128, ClientError> {
    let w = word(ret, index, what)?;
    if w[..16].iter().any(|b| *b != 0) {
        // Allowances are often type(uint256).max: saturate rather than fail.
        return Ok(u128::MAX);
    }
    let mut b = [0u8; 16];
    b.copy_from_slice(&w[16..]);
    Ok(u128::from_be_bytes(b))
}

/// Decodes an `address`.
pub fn decode_address(ret: &[u8], index: usize, what: &str) -> Result<EvmAddress, ClientError> {
    let w = word(ret, index, what)?;
    if w[..12].iter().any(|b| *b != 0) {
        return Err(ClientError::Rpc(format!("{what}: not an address")));
    }
    let mut a = [0u8; 20];
    a.copy_from_slice(&w[12..]);
    Ok(EvmAddress::from_bytes(a))
}

/// A paywall listing, as `getListing` returns it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Listing {
    /// Creator, or the zero address when not listed.
    pub creator: EvmAddress,
    /// Where sale proceeds go.
    pub payout: EvmAddress,
    /// Price in token base units.
    pub price: u128,
    /// Whether sales are open.
    pub active: bool,
    /// Buyers plus gifts.
    pub access_count: u64,
}

impl Listing {
    /// Whether the post has been listed at all.
    pub fn exists(&self) -> bool {
        self.creator.as_bytes() != &[0u8; 20]
    }

    /// Decodes the static `(address,address,uint256,bool,uint64)` tuple.
    pub fn decode(ret: &[u8]) -> Result<Self, ClientError> {
        Ok(Self {
            creator: decode_address(ret, 0, "getListing.creator")?,
            payout: decode_address(ret, 1, "getListing.payout")?,
            price: decode_uint(ret, 2, "getListing.price")?,
            active: decode_bool(&word(ret, 3, "getListing.active")?, "getListing.active")?,
            access_count: decode_uint(ret, 4, "getListing.accessCount")?.min(u64::MAX as u128)
                as u64,
        })
    }
}

/// Outcome of [`Paywall::buy`].
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Purchase {
    /// `approve` transaction hash, when an approval was needed.
    pub approve_tx: Option<String>,
    /// `buy` transaction hash.
    pub buy_tx: String,
    /// Price paid, in token base units.
    pub price: u128,
}

/// A paywall contract on one chain.
#[derive(Clone)]
pub struct Paywall {
    /// RPC client for the paywall's chain.
    pub rpc: EvmRpc,
    /// EIP-155 chain id.
    pub chain_id: u64,
    /// Contract address.
    pub address: EvmAddress,
    /// How long to wait for each transaction to be mined.
    pub tx_timeout: Duration,
}

impl Paywall {
    /// A paywall at `address` on `chain_id`, reached through `rpc`.
    pub fn new(rpc: EvmRpc, chain_id: u64, address: EvmAddress) -> Self {
        Self {
            rpc,
            chain_id,
            address,
            tx_timeout: Duration::from_secs(180),
        }
    }

    /// Fails unless the RPC serves the chain this paywall is on, so a key
    /// for Base is never used to sign on another chain by mistake.
    pub async fn check_chain(&self) -> Result<(), ClientError> {
        let got = self.rpc.chain_id().await?;
        if got != self.chain_id {
            return Err(ClientError::WrongChain {
                expected: self.chain_id,
                got,
            });
        }
        Ok(())
    }

    /// The payment token.
    pub async fn token(&self) -> Result<EvmAddress, ClientError> {
        let ret = self
            .rpc
            .call_at(&self.address, &selector("token()"), "latest")
            .await?;
        decode_address(&ret, 0, "token")
    }

    /// The listing for `content_id`.
    pub async fn listing(&self, content_id: &[u8; 32]) -> Result<Listing, ClientError> {
        let ret = self
            .rpc
            .call_at(&self.address, &get_listing_calldata(content_id), "latest")
            .await?;
        Listing::decode(&ret)
    }

    /// `hasAccess(user, content_id)` at `block` (`latest`, `safe`, …).
    pub async fn has_access(
        &self,
        user: &EvmAddress,
        content_id: &[u8; 32],
        block: &str,
    ) -> Result<bool, ClientError> {
        let ret = self
            .rpc
            .call_at(&self.address, &has_access_calldata(user, content_id), block)
            .await?;
        decode_bool(&ret, "hasAccess")
    }

    async fn send_and_wait(
        &self,
        key: &SigningKey,
        to: &EvmAddress,
        data: Vec<u8>,
        what: &str,
    ) -> Result<String, ClientError> {
        let hash = self.rpc.send_call(key, self.chain_id, to, data).await?;
        let receipt = self.rpc.wait_for_receipt(&hash, self.tx_timeout).await?;
        if !receipt.success {
            return Err(ClientError::Reverted(format!("{what} ({hash})")));
        }
        Ok(hash)
    }

    /// Lists a post. The caller's address becomes its creator, so the content
    /// id is `contentIdFor(caller, salt)`. Returns the transaction hash.
    pub async fn list(
        &self,
        key: &SigningKey,
        salt: &[u8; 32],
        price: u128,
        payout: &EvmAddress,
    ) -> Result<String, ClientError> {
        self.check_chain().await?;
        self.send_and_wait(
            key,
            &self.address,
            list_calldata(salt, price, payout),
            "list",
        )
        .await
    }

    /// Gives `beneficiary` free access to one of the caller's posts.
    pub async fn grant(
        &self,
        key: &SigningKey,
        content_id: &[u8; 32],
        beneficiary: &EvmAddress,
    ) -> Result<String, ClientError> {
        self.check_chain().await?;
        self.send_and_wait(
            key,
            &self.address,
            grant_calldata(content_id, beneficiary),
            "grant",
        )
        .await
    }

    /// Buys `content_id` for the key's own address, approving the token
    /// first if the allowance is short. Fails before spending anything if the
    /// price is above `max_price`, sales are closed, or the buyer already has
    /// access.
    pub async fn buy(
        &self,
        key: &SigningKey,
        content_id: &[u8; 32],
        max_price: u128,
    ) -> Result<Purchase, ClientError> {
        self.check_chain().await?;
        let buyer = EvmAddress::from_verifying_key(key.verifying_key());
        let listing = self.listing(content_id).await?;
        if !listing.exists() {
            return Err(ClientError::Paywall("post is not listed".into()));
        }
        if !listing.active {
            return Err(ClientError::Paywall(
                "sales for this post are closed".into(),
            ));
        }
        if listing.price > max_price {
            return Err(ClientError::Paywall(format!(
                "price {} is above your maximum {max_price}",
                listing.price
            )));
        }
        if self.has_access(&buyer, content_id, "latest").await? {
            return Err(ClientError::Paywall("you already have access".into()));
        }

        let mut approve_tx = None;
        if listing.price > 0 {
            let token = self.token().await?;
            let balance = decode_uint(
                &self
                    .rpc
                    .call_at(&token, &balance_of_calldata(&buyer), "latest")
                    .await?,
                0,
                "balanceOf",
            )?;
            if balance < listing.price {
                return Err(ClientError::Paywall(format!(
                    "balance {balance} is below the price {}",
                    listing.price
                )));
            }
            let allowance = decode_uint(
                &self
                    .rpc
                    .call_at(&token, &allowance_calldata(&buyer, &self.address), "latest")
                    .await?,
                0,
                "allowance",
            )?;
            if allowance < listing.price {
                approve_tx = Some(
                    self.send_and_wait(
                        key,
                        &token,
                        approve_calldata(&self.address, listing.price),
                        "approve",
                    )
                    .await?,
                );
            }
        }
        let buy_tx = self
            .send_and_wait(
                key,
                &self.address,
                buy_calldata(content_id, &buyer, listing.price),
                "buy",
            )
            .await?;
        Ok(Purchase {
            approve_tx,
            buy_tx,
            price: listing.price,
        })
    }

    /// Polls until `user` has access at `block`, or `timeout` passes. Key
    /// servers read at `safe` by default, which trails `latest` on Base by
    /// a few minutes.
    pub async fn wait_for_access(
        &self,
        user: &EvmAddress,
        content_id: &[u8; 32],
        block: &str,
        timeout: Duration,
    ) -> Result<(), ClientError> {
        let deadline = tokio::time::Instant::now() + timeout;
        loop {
            if self.has_access(user, content_id, block).await? {
                return Ok(());
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(ClientError::Timeout(format!("access at block tag {block}")));
            }
            tokio::time::sleep(self.rpc.poll_interval).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_selectors() {
        // Well-known ERC-20 selectors.
        assert_eq!(
            hex::encode(selector("approve(address,uint256)")),
            "095ea7b3"
        );
        assert_eq!(
            hex::encode(selector("allowance(address,address)")),
            "dd62ed3e"
        );
        assert_eq!(hex::encode(selector("balanceOf(address)")), "70a08231");
        assert_eq!(
            hex::encode(selector("transferFrom(address,address,uint256)")),
            "23b872dd"
        );
    }

    #[test]
    fn buy_calldata_layout() {
        let cid = [0x11u8; 32];
        let who = EvmAddress::parse("0x00000000000000000000000000000000000000bb").unwrap();
        let data = buy_calldata(&cid, &who, 5_000_000);
        assert_eq!(data.len(), 4 + 3 * 32);
        assert_eq!(&data[4..36], &cid);
        assert_eq!(data[4 + 32 + 31], 0xbb);
        assert_eq!(&data[4 + 64 + 28..], &5_000_000u32.to_be_bytes());
    }

    #[test]
    fn listing_decodes() {
        let mut ret = vec![0u8; 5 * 32];
        ret[31] = 0xaa; // creator
        ret[63] = 0xbb; // payout
        ret[95] = 7; // price
        ret[127] = 1; // active
        ret[159] = 3; // accessCount
        let l = Listing::decode(&ret).unwrap();
        assert!(l.exists());
        assert_eq!(l.price, 7);
        assert!(l.active);
        assert_eq!(l.access_count, 3);
        assert!(!Listing::decode(&[0u8; 160]).unwrap().exists());
        assert!(Listing::decode(&[0u8; 100]).is_err());
    }

    #[test]
    fn uint_saturates_and_bool_is_strict() {
        let max = [0xffu8; 32];
        assert_eq!(decode_uint(&max, 0, "x").unwrap(), u128::MAX);
        let mut two = [0u8; 32];
        two[31] = 2;
        assert!(decode_bool(&two, "x").is_err());
    }
}
