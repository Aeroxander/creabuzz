//! Configuration for sealed (paid) posts (creabuzz).
//!
//! | variable | meaning | default |
//! | --- | --- | --- |
//! | `BUZZ_SEALED_CHAIN_ID` | chain the paywall lives on | `84532` (Base Sepolia) |
//! | `BUZZ_SEALED_PAYWALL` | `CreabuzzPaywall` address | unset: paid posts off |
//! | `BUZZ_SEALED_OPERATORS` | key server URLs, comma-separated | unset: paid posts off |
//! | `BUZZ_SEALED_BOND` | `OperatorBond` registry, used when `BUZZ_SEALED_OPERATORS` is unset | unset |
//! | `BUZZ_SEALED_OPERATOR_NAMES` | display names, comma-separated, same order | URL hosts |
//! | `BUZZ_SEALED_RPC_URL` | JSON-RPC for paywall reads | public Base / Base Sepolia RPC |
//! | `BUZZ_SEALED_PAYMENT` | `kernel` (one sponsored user operation) or `eoa` (two plain transactions) | `kernel` |
//! | `BUZZ_SEALED_THRESHOLD` | shares needed for new posts | `2` |

/// How purchases are sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PaymentMode {
    /// `approve` + `buy` batched in one ZeroDev Kernel user operation, with
    /// gas sponsored by the project's paymaster policy.
    Kernel,
    /// Two EIP-1559 transactions from the owner EOA, which pays gas in ETH.
    Eoa,
}

/// A key server as shown to users.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct OperatorEntry {
    /// Base URL.
    pub url: String,
    /// Display name.
    pub name: String,
}

/// Sealed-post settings for this app.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealedConfig {
    /// Paywall chain id.
    pub chain_id: u64,
    /// Paywall address, when configured.
    pub paywall: Option<String>,
    /// Key servers.
    pub operators: Vec<OperatorEntry>,
    /// `OperatorBond` registry address, used when `operators` is empty.
    pub bond: Option<String>,
    /// JSON-RPC URL for the paywall chain.
    pub rpc_url: String,
    /// Purchase path.
    pub payment: PaymentMode,
    /// Shares needed to unlock new posts.
    pub threshold: u8,
}

fn default_rpc(chain_id: u64) -> String {
    match chain_id {
        8453 => "https://mainnet.base.org".into(),
        _ => "https://sepolia.base.org".into(),
    }
}

pub(crate) fn host_of(url: &str) -> String {
    url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string))
        .unwrap_or_else(|| url.to_string())
}

impl SealedConfig {
    /// Reads the environment.
    pub fn from_env() -> Self {
        Self::from_lookup(|name| std::env::var(name).ok())
    }

    /// Builds config from any variable lookup (tests pass a map).
    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let chain_id = get("BUZZ_SEALED_CHAIN_ID")
            .and_then(|v| v.trim().parse().ok())
            .unwrap_or(84532);
        let paywall = get("BUZZ_SEALED_PAYWALL")
            .map(|v| v.trim().to_ascii_lowercase())
            .filter(|v| !v.is_empty());
        let urls: Vec<String> = get("BUZZ_SEALED_OPERATORS")
            .unwrap_or_default()
            .split(',')
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty())
            .collect();
        let names: Vec<String> = get("BUZZ_SEALED_OPERATOR_NAMES")
            .unwrap_or_default()
            .split(',')
            .map(|s| s.trim().to_string())
            .collect();
        let operators = urls
            .iter()
            .enumerate()
            .map(|(i, url)| OperatorEntry {
                url: url.clone(),
                name: names
                    .get(i)
                    .filter(|n| !n.is_empty())
                    .cloned()
                    .unwrap_or_else(|| host_of(url)),
            })
            .collect();
        let bond = get("BUZZ_SEALED_BOND")
            .map(|v| v.trim().to_ascii_lowercase())
            .filter(|v| !v.is_empty());
        let rpc_url = get("BUZZ_SEALED_RPC_URL")
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| default_rpc(chain_id));
        let payment = match get("BUZZ_SEALED_PAYMENT").as_deref().map(str::trim) {
            Some("eoa") => PaymentMode::Eoa,
            _ => PaymentMode::Kernel,
        };
        let threshold = get("BUZZ_SEALED_THRESHOLD")
            .and_then(|v| v.trim().parse().ok())
            .unwrap_or(2);
        Self {
            chain_id,
            paywall,
            operators,
            bond,
            rpc_url,
            payment,
            threshold,
        }
    }

    /// Whether paid posts can be bought and published.
    pub fn is_configured(&self) -> bool {
        self.paywall.is_some() && (!self.operators.is_empty() || self.bond.is_some())
    }

    /// Key server URLs.
    pub fn operator_urls(&self) -> Vec<String> {
        self.operators.iter().map(|o| o.url.clone()).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn cfg(vars: &[(&str, &str)]) -> SealedConfig {
        let map: HashMap<String, String> = vars
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        SealedConfig::from_lookup(|k| map.get(k).cloned())
    }

    #[test]
    fn unconfigured_by_default() {
        let c = cfg(&[]);
        assert!(!c.is_configured());
        assert_eq!(c.chain_id, 84532);
        assert_eq!(c.rpc_url, "https://sepolia.base.org");
        assert_eq!(c.payment, PaymentMode::Kernel);
        assert_eq!(c.threshold, 2);
    }

    #[test]
    fn registry_alone_is_enough() {
        let c = cfg(&[
            (
                "BUZZ_SEALED_PAYWALL",
                "0xAA00000000000000000000000000000000000000",
            ),
            (
                "BUZZ_SEALED_BOND",
                " 0xBD00000000000000000000000000000000000000 ",
            ),
        ]);
        assert!(c.is_configured());
        assert!(c.operators.is_empty());
        assert_eq!(
            c.bond.as_deref(),
            Some("0xbd00000000000000000000000000000000000000")
        );
    }

    #[test]
    fn operators_get_names_or_hosts() {
        let c = cfg(&[
            ("BUZZ_SEALED_CHAIN_ID", "8453"),
            ("BUZZ_SEALED_PAYWALL", " 0xABC "),
            (
                "BUZZ_SEALED_OPERATORS",
                "https://ks.creabuzz.example/, https://keys.partner.example",
            ),
            ("BUZZ_SEALED_OPERATOR_NAMES", "Creabuzz,"),
            ("BUZZ_SEALED_PAYMENT", "eoa"),
        ]);
        assert!(c.is_configured());
        assert_eq!(c.paywall.as_deref(), Some("0xabc"));
        assert_eq!(c.rpc_url, "https://mainnet.base.org");
        assert_eq!(c.payment, PaymentMode::Eoa);
        assert_eq!(c.operators[0].name, "Creabuzz");
        assert_eq!(c.operators[0].url, "https://ks.creabuzz.example");
        assert_eq!(c.operators[1].name, "keys.partner.example");
    }
}
