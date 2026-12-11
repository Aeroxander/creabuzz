//! Abuse limits: per-key token buckets and a cache of positive access checks.
//!
//! A refused key request still costs the operator an `eth_call` (and, for
//! smart accounts, signature checks over RPC), so requests are limited per
//! client IP before any work and per buyer after the signature checks out.
//! A positive `hasAccess` answer can be cached, but only where access is never taken back.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Mutex;
use std::time::Instant;

use buzz_sealed::CONTENT_ID_LENGTH;

/// Token buckets keyed by string (IP or buyer address).
pub struct RateLimiter {
    capacity: f64,
    refill_per_sec: f64,
    max_keys: usize,
    buckets: Mutex<HashMap<String, (f64, Instant)>>,
}

impl RateLimiter {
    /// `per_minute` requests per key, with bursts up to `per_minute`.
    /// `per_minute == 0` disables the limiter.
    pub fn new(per_minute: u32, max_keys: usize) -> Self {
        Self {
            capacity: f64::from(per_minute),
            refill_per_sec: f64::from(per_minute) / 60.0,
            max_keys,
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// Takes one token for `key`; `false` means the caller is over its limit.
    pub fn allow(&self, key: &str) -> bool {
        self.allow_n(key, 1)
    }

    /// Takes `cost` tokens for `key` at once (one per chain read a request will make);
    /// `false` means the caller is over its limit and nothing is taken. A cost above the
    /// whole budget takes the whole budget, so such a request needs a full bucket.
    pub fn allow_n(&self, key: &str, cost: u32) -> bool {
        self.allow_n_at(key, cost, Instant::now())
    }

    #[cfg(test)]
    fn allow_at(&self, key: &str, now: Instant) -> bool {
        self.allow_n_at(key, 1, now)
    }

    fn allow_n_at(&self, key: &str, cost: u32, now: Instant) -> bool {
        if self.capacity == 0.0 || cost == 0 {
            return true;
        }
        let cost = f64::from(cost).min(self.capacity);
        let Ok(mut buckets) = self.buckets.lock() else {
            // A poisoned lock means a panic elsewhere; fail open rather than
            // locking every buyer out.
            return true;
        };
        if buckets.len() >= self.max_keys && !buckets.contains_key(key) {
            // Drop buckets that have refilled completely: they carry no state.
            let (cap, rate) = (self.capacity, self.refill_per_sec);
            buckets.retain(|_, (tokens, at)| {
                *tokens + now.duration_since(*at).as_secs_f64() * rate < cap
            });
            if buckets.len() >= self.max_keys {
                return false;
            }
        }
        let entry = buckets
            .entry(key.to_string())
            .or_insert((self.capacity, now));
        let elapsed = now.duration_since(entry.1).as_secs_f64();
        entry.0 = (entry.0 + elapsed * self.refill_per_sec).min(self.capacity);
        entry.1 = now;
        if entry.0 >= cost {
            entry.0 -= cost;
            true
        } else {
            false
        }
    }
}

type CacheKey = [u8; 40 + CONTENT_ID_LENGTH];

/// Bounded set of `(paywall, buyer, contentId)` known to have access.
pub struct AccessCache {
    max: usize,
    inner: Mutex<(HashSet<CacheKey>, VecDeque<CacheKey>)>,
}

fn cache_key(
    paywall: &[u8; 20],
    buyer: &[u8; 20],
    content_id: &[u8; CONTENT_ID_LENGTH],
) -> CacheKey {
    let mut k = [0u8; 40 + CONTENT_ID_LENGTH];
    k[..20].copy_from_slice(paywall);
    k[20..40].copy_from_slice(buyer);
    k[40..].copy_from_slice(content_id);
    k
}

impl AccessCache {
    /// A cache holding at most `max` entries (oldest evicted first).
    pub fn new(max: usize) -> Self {
        Self {
            max,
            inner: Mutex::new((HashSet::new(), VecDeque::new())),
        }
    }

    /// Whether access was seen before.
    pub fn contains(
        &self,
        paywall: &[u8; 20],
        buyer: &[u8; 20],
        content_id: &[u8; CONTENT_ID_LENGTH],
    ) -> bool {
        self.inner
            .lock()
            .map(|g| g.0.contains(&cache_key(paywall, buyer, content_id)))
            .unwrap_or(false)
    }

    /// Records access.
    pub fn insert(
        &self,
        paywall: &[u8; 20],
        buyer: &[u8; 20],
        content_id: &[u8; CONTENT_ID_LENGTH],
    ) {
        if self.max == 0 {
            return;
        }
        let Ok(mut g) = self.inner.lock() else {
            return;
        };
        let k = cache_key(paywall, buyer, content_id);
        if g.0.insert(k) {
            g.1.push_back(k);
            while g.1.len() > self.max {
                if let Some(old) = g.1.pop_front() {
                    g.0.remove(&old);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn bucket_allows_burst_then_refills() {
        let limiter = RateLimiter::new(3, 100);
        let t0 = Instant::now();
        assert!(limiter.allow_at("a", t0));
        assert!(limiter.allow_at("a", t0));
        assert!(limiter.allow_at("a", t0));
        assert!(!limiter.allow_at("a", t0));
        assert!(limiter.allow_at("b", t0), "keys are independent");
        // 3 per minute: one token back after 20 seconds.
        assert!(limiter.allow_at("a", t0 + Duration::from_secs(20)));
        assert!(!limiter.allow_at("a", t0 + Duration::from_secs(21)));
    }

    #[test]
    fn a_cost_takes_that_many_tokens_or_nothing() {
        let limiter = RateLimiter::new(10, 100);
        let t0 = Instant::now();
        assert!(limiter.allow_n_at("a", 7, t0));
        assert!(!limiter.allow_n_at("a", 4, t0), "3 left, 4 wanted");
        assert!(limiter.allow_n_at("a", 3, t0), "the refusal took nothing");
        assert!(!limiter.allow_n_at("a", 1, t0));
        assert!(limiter.allow_n_at("a", 0, t0), "a cost of zero is free");
        // Above the whole budget: takes all of it, and needs a full bucket.
        assert!(limiter.allow_n_at("b", 64, t0));
        assert!(!limiter.allow_n_at("b", 64, t0 + Duration::from_secs(30)));
        assert!(limiter.allow_n_at("b", 64, t0 + Duration::from_secs(61)));
    }

    #[test]
    fn zero_disables_and_key_cap_holds() {
        let off = RateLimiter::new(0, 1);
        assert!((0..100).all(|_| off.allow("x")));

        let limiter = RateLimiter::new(1, 2);
        let t0 = Instant::now();
        assert!(limiter.allow_at("a", t0));
        assert!(limiter.allow_at("b", t0));
        // Both buckets are empty, so neither can be dropped: new keys wait.
        assert!(!limiter.allow_at("c", t0));
        // Once they refill, they are dropped and "c" gets a bucket.
        assert!(limiter.allow_at("c", t0 + Duration::from_secs(61)));
    }

    #[test]
    fn access_cache_evicts_oldest() {
        let cache = AccessCache::new(2);
        let (p, b) = ([1u8; 20], [2u8; 20]);
        cache.insert(&p, &b, &[1; CONTENT_ID_LENGTH]);
        cache.insert(&p, &b, &[2; CONTENT_ID_LENGTH]);
        cache.insert(&p, &b, &[3; CONTENT_ID_LENGTH]);
        assert!(!cache.contains(&p, &b, &[1; CONTENT_ID_LENGTH]));
        assert!(cache.contains(&p, &b, &[2; CONTENT_ID_LENGTH]));
        assert!(cache.contains(&p, &b, &[3; CONTENT_ID_LENGTH]));
        assert!(!cache.contains(&p, &[9; 20], &[3; CONTENT_ID_LENGTH]));
    }
}
