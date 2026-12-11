//! Abuse limits: per-key token buckets and a cache of positive access checks.
//!
//! A refused key request still costs the operator an `eth_call` (and, for
//! smart accounts, signature checks over RPC), so requests are limited per
//! client IP before any work and per buyer after the signature checks out.
//! Purchases are never revoked, so a positive `hasAccess` answer is cached.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::Mutex;
use std::time::Instant;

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
        self.allow_at(key, Instant::now())
    }

    fn allow_at(&self, key: &str, now: Instant) -> bool {
        if self.capacity == 0.0 {
            return true;
        }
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
        if entry.0 >= 1.0 {
            entry.0 -= 1.0;
            true
        } else {
            false
        }
    }
}

type CacheKey = [u8; 72];

/// Bounded set of `(paywall, buyer, contentId)` known to have access.
pub struct AccessCache {
    max: usize,
    inner: Mutex<(HashSet<CacheKey>, VecDeque<CacheKey>)>,
}

fn cache_key(paywall: &[u8; 20], buyer: &[u8; 20], content_id: &[u8; 32]) -> [u8; 72] {
    let mut k = [0u8; 72];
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
    pub fn contains(&self, paywall: &[u8; 20], buyer: &[u8; 20], content_id: &[u8; 32]) -> bool {
        self.inner
            .lock()
            .map(|g| g.0.contains(&cache_key(paywall, buyer, content_id)))
            .unwrap_or(false)
    }

    /// Records access.
    pub fn insert(&self, paywall: &[u8; 20], buyer: &[u8; 20], content_id: &[u8; 32]) {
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
        cache.insert(&p, &b, &[1; 32]);
        cache.insert(&p, &b, &[2; 32]);
        cache.insert(&p, &b, &[3; 32]);
        assert!(!cache.contains(&p, &b, &[1; 32]));
        assert!(cache.contains(&p, &b, &[2; 32]));
        assert!(cache.contains(&p, &b, &[3; 32]));
        assert!(!cache.contains(&p, &[9; 20], &[3; 32]));
    }
}
