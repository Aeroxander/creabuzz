//! A scripted chain for the confirmation tests: blocks with times, a node that answers `eth_getBlockByNumber`,
//! `eth_syncing` and `hasAccess` reads, and counters of how often it was asked.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use buzz_evm_auth::{BlockHead, EvmAddress, EvmAuthError, JsonRpc};
use buzz_sealed::CONTENT_ID_LENGTH;

type Who = ([u8; 20], [u8; CONTENT_ID_LENGTH]);

/// A chain whose block `n` has the time `time(n)` (unless overridden) and a hash made from `n` and `salt`.
pub struct FakeChain {
    head: AtomicU64,
    time: Box<dyn Fn(u64) -> u64 + Send + Sync>,
    overrides: Mutex<HashMap<u64, u64>>,
    /// Changing it makes every hash handed out before unknown, like a block that was replaced.
    pub salt: AtomicU64,
    /// Blocks the `safe` tag trails the head by.
    pub safe_lag: AtomicU64,
    /// What `eth_syncing` says.
    pub syncing: AtomicBool,
    /// Every block read (`latest` or a number) fails.
    pub fail_blocks: AtomicBool,
    /// The first block that holds the paywall contract's code; a read at an earlier block returns no data at all.
    pub deployed_from: AtomicU64,
    /// A `hasAccess` read on a block named by hash fails (a node that prunes state or cannot take a hash).
    pub reject_hash_calls: AtomicBool,
    /// Milliseconds a read of the head takes.
    pub head_delay_ms: AtomicU64,
    /// Added to the number of every block read by number: a node that answers another block than the one asked for.
    pub misnumber: AtomicU64,
    paid_from: Mutex<HashMap<Who, u64>>,
    /// Reads of `latest` through `eth_block`.
    pub head_reads: AtomicUsize,
    /// Reads of a block by number through `eth_block`.
    pub block_reads: AtomicUsize,
    /// Reads of `eth_syncing`.
    pub syncing_reads: AtomicUsize,
    /// The numbers read by number, in order.
    pub numbers_read: Mutex<Vec<u64>>,
    /// The block text of every `eth_call_at`, in order.
    pub calls: Mutex<Vec<String>>,
}

impl FakeChain {
    /// A chain whose newest block is `head`.
    pub fn new(head: u64, time: impl Fn(u64) -> u64 + Send + Sync + 'static) -> Self {
        Self {
            head: AtomicU64::new(head),
            time: Box::new(time),
            overrides: Mutex::new(HashMap::new()),
            salt: AtomicU64::new(1),
            safe_lag: AtomicU64::new(2),
            syncing: AtomicBool::new(false),
            fail_blocks: AtomicBool::new(false),
            deployed_from: AtomicU64::new(0),
            reject_hash_calls: AtomicBool::new(false),
            head_delay_ms: AtomicU64::new(0),
            misnumber: AtomicU64::new(0),
            paid_from: Mutex::new(HashMap::new()),
            head_reads: AtomicUsize::new(0),
            block_reads: AtomicUsize::new(0),
            syncing_reads: AtomicUsize::new(0),
            numbers_read: Mutex::new(Vec::new()),
            calls: Mutex::new(Vec::new()),
        }
    }

    /// Nine blocks a second, starting at `start`: nine blocks share every second.
    pub fn nine_a_second(head: u64, start: u64) -> Self {
        Self::new(head, move |n| start + n / 9)
    }

    pub fn head(&self) -> u64 {
        self.head.load(Ordering::SeqCst)
    }

    pub fn set_head(&self, number: u64) {
        self.head.store(number, Ordering::SeqCst);
    }

    /// Gives block `number` this time, whatever the rule says.
    pub fn set_time(&self, number: u64, time: u64) {
        self.overrides.lock().expect("lock").insert(number, time);
    }

    pub fn time_at(&self, number: u64) -> u64 {
        match self.overrides.lock().expect("lock").get(&number) {
            Some(t) => *t,
            None => (self.time)(number),
        }
    }

    /// From block `number` on, `hasAccess(buyer, cid)` is true.
    pub fn pay(&self, buyer: &EvmAddress, cid: [u8; CONTENT_ID_LENGTH], number: u64) {
        self.paid_from
            .lock()
            .expect("lock")
            .insert((*buyer.as_bytes(), cid), number);
    }

    pub fn hash_of(&self, number: u64) -> String {
        format!("0x{:016x}{number:048x}", self.salt.load(Ordering::SeqCst))
    }

    /// The block number a hash of this chain names, or `None` for a hash of another salt or a bad one.
    pub fn number_of(&self, hash: &str) -> Option<u64> {
        let digits = hash.strip_prefix("0x").filter(|d| d.len() == 64)?;
        let salt = u64::from_str_radix(&digits[..16], 16).ok()?;
        let number = u64::from_str_radix(&digits[48..], 16).ok()?;
        (salt == self.salt.load(Ordering::SeqCst) && number <= self.head()).then_some(number)
    }

    fn resolve(&self, selector: &str) -> Result<u64, EvmAuthError> {
        let missing = || EvmAuthError::Rpc("unknown block".into());
        if selector == "latest" {
            return Ok(self.head());
        }
        if selector == "safe" {
            return Ok(self
                .head()
                .saturating_sub(self.safe_lag.load(Ordering::SeqCst)));
        }
        if selector.len() == 66 {
            return self.number_of(selector).ok_or_else(missing);
        }
        let n = selector
            .strip_prefix("0x")
            .and_then(|d| u64::from_str_radix(d, 16).ok())
            .ok_or_else(missing)?;
        (n <= self.head()).then_some(n).ok_or_else(missing)
    }
}

#[async_trait::async_trait]
impl JsonRpc for FakeChain {
    async fn eth_get_code(&self, _address: &EvmAddress) -> Result<Vec<u8>, EvmAuthError> {
        Ok(vec![])
    }

    async fn eth_call(&self, to: &EvmAddress, data: &[u8]) -> Result<Vec<u8>, EvmAuthError> {
        self.eth_call_at(to, data, "latest").await
    }

    async fn eth_call_at(
        &self,
        _to: &EvmAddress,
        data: &[u8],
        block: &str,
    ) -> Result<Vec<u8>, EvmAuthError> {
        self.calls.lock().expect("lock").push(block.to_string());
        if block.len() == 66 && self.reject_hash_calls.load(Ordering::SeqCst) {
            return Err(EvmAuthError::Rpc("missing trie node".into()));
        }
        let number = self.resolve(block)?;
        if number < self.deployed_from.load(Ordering::SeqCst) {
            return Ok(Vec::new());
        }
        let user: [u8; 20] = data[16..36].try_into().expect("address");
        let cid: [u8; CONTENT_ID_LENGTH] = data[100..100 + CONTENT_ID_LENGTH]
            .try_into()
            .expect("content id");
        let paid = self
            .paid_from
            .lock()
            .expect("lock")
            .get(&(user, cid))
            .is_some_and(|from| number >= *from);
        let mut word = vec![0u8; 32];
        word[31] = u8::from(paid);
        Ok(word)
    }

    async fn eth_block(&self, selector: &str) -> Result<BlockHead, EvmAuthError> {
        if selector == "latest" {
            self.head_reads.fetch_add(1, Ordering::SeqCst);
            let delay = self.head_delay_ms.load(Ordering::SeqCst);
            if delay > 0 {
                tokio::time::sleep(Duration::from_millis(delay)).await;
            }
        } else if selector != "safe" {
            self.block_reads.fetch_add(1, Ordering::SeqCst);
        }
        if self.fail_blocks.load(Ordering::SeqCst) {
            return Err(EvmAuthError::Rpc("node down".into()));
        }
        let number = self.resolve(selector)?;
        if selector != "latest" && selector != "safe" {
            self.numbers_read.lock().expect("lock").push(number);
        }
        let by_number = selector != "latest" && selector != "safe";
        Ok(BlockHead {
            number: if by_number {
                number + self.misnumber.load(Ordering::SeqCst)
            } else {
                number
            },
            timestamp: self.time_at(number),
            hash: self.hash_of(number),
        })
    }

    async fn eth_syncing(&self) -> Result<bool, EvmAuthError> {
        self.syncing_reads.fetch_add(1, Ordering::SeqCst);
        Ok(self.syncing.load(Ordering::SeqCst))
    }
}
