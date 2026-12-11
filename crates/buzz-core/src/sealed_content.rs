//! creabuzz: sealed (payment-gated) content events.
//!
//! A kind-[`KIND_SEALED_CONTENT`] event announces a paid post. Its `content`
//! is a public teaser; the post itself is an encrypted blob on Blossom whose
//! key is split t-of-n across key servers with Seal (see the `buzz-sealed`
//! crate). Key servers release their share only after the paywall contract
//! named in the event says the buyer paid.
//!
//! This module checks the event's shape only. It does not decode the Seal
//! header, so the relay does not depend on the pairing-crypto stack; clients
//! check that the header's namespace and content id match the `paywall` tag
//! before paying.
//!
//! # Tags
//!
//! | tag | values | required |
//! | --- | --- | --- |
//! | `d` | `<contentId>`: 64 lowercase hex chars | yes |
//! | `paywall` | `<chainId>` (decimal), `<0x paywall address>`, `<contentId>` | yes |
//! | `seal` | base64 Seal header (BCS) | yes |
//! | `x` | sha256 of the encrypted blob, 64 hex chars | yes |
//! | `url` | Blossom URL of the encrypted blob (`https://` or `http://`) | yes |
//! | `price` | `<amount in token base units>`, `<token symbol>` | no |
//! | `m` | MIME type of the plaintext | no |
//! | `size` | plaintext size in bytes | no |
//! | `thumb` | public preview image URL | no |
//! | `ks` | key server base URL (repeatable, at most [`MAX_KEY_SERVER_HINTS`]) | no |
//!
//! `ks` tags are hints for clients that have no configured operator list
//! (phones). They grant nothing: a server only helps if it holds one of the
//! keys named in the Seal header and the buyer paid.
//!
//! The `d` tag equals the paywall `contentId`, so each post is one
//! addressable event per creator and the relay keeps only its latest version.

use crate::kind::KIND_SEALED_CONTENT;
use nostr::Event;

/// Upper bound on the base64 `seal` header. A header holds 1 G2 nonce plus
/// one 32-byte share per key server, so even 255 servers stay far below this.
pub const MAX_SEAL_HEADER_LEN: usize = 16 * 1024;

/// Most `ks` key server hints accepted on one event.
pub const MAX_KEY_SERVER_HINTS: usize = 32;

/// Errors from [`parse_sealed_content`].
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum SealedContentError {
    /// The event kind is not [`KIND_SEALED_CONTENT`].
    #[error("wrong kind: expected {KIND_SEALED_CONTENT}, got {got}")]
    WrongKind {
        /// The kind found.
        got: u32,
    },
    /// A required tag is absent.
    #[error("missing `{0}` tag")]
    MissingTag(&'static str),
    /// A tag that must appear once appears more than once.
    #[error("duplicate `{0}` tag")]
    DuplicateTag(&'static str),
    /// A tag value is malformed.
    #[error("invalid `{tag}` tag: {reason}")]
    InvalidTag {
        /// The tag name.
        tag: &'static str,
        /// Why it was rejected.
        reason: &'static str,
    },
    /// `d` and the paywall `contentId` differ.
    #[error("`d` tag must equal the paywall contentId")]
    ContentIdMismatch,
}

/// The parsed, validated fields of a sealed-content event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SealedContent {
    /// Paywall `contentId`, lowercase hex (also the `d` tag).
    pub content_id: String,
    /// EIP-155 chain id of the paywall contract.
    pub chain_id: u64,
    /// Paywall contract address, lowercase `0x` hex.
    pub paywall: String,
    /// Base64 Seal header.
    pub seal_header: String,
    /// sha256 of the encrypted blob, lowercase hex.
    pub blob_sha256: String,
    /// Blossom URL of the encrypted blob.
    pub url: String,
    /// Price in token base units and the token symbol, when given.
    pub price: Option<(u128, String)>,
    /// MIME type of the plaintext, when given.
    pub mime: Option<String>,
    /// Plaintext size in bytes, when given.
    pub size: Option<u64>,
    /// Public preview image URL, when given.
    pub thumb: Option<String>,
    /// Key server URLs from `ks` tags, in event order.
    pub key_servers: Vec<String>,
}

fn single<'a>(
    event: &'a Event,
    name: &'static str,
) -> Result<Option<&'a [String]>, SealedContentError> {
    let mut found = None;
    for tag in event.tags.iter() {
        let values = tag.as_slice();
        if values.first().map(String::as_str) == Some(name) {
            if found.is_some() {
                return Err(SealedContentError::DuplicateTag(name));
            }
            found = Some(&values[1..]);
        }
    }
    Ok(found)
}

fn required<'a>(event: &'a Event, name: &'static str) -> Result<&'a [String], SealedContentError> {
    single(event, name)?.ok_or(SealedContentError::MissingTag(name))
}

fn first<'a>(values: &'a [String], tag: &'static str) -> Result<&'a str, SealedContentError> {
    values
        .first()
        .map(String::as_str)
        .filter(|v| !v.is_empty())
        .ok_or(SealedContentError::InvalidTag {
            tag,
            reason: "empty value",
        })
}

fn is_lower_hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_http_url(s: &str) -> bool {
    s.starts_with("https://") || s.starts_with("http://")
}

/// Validates a sealed-content event and returns its fields.
pub fn parse_sealed_content(event: &Event) -> Result<SealedContent, SealedContentError> {
    let kind = event.kind.as_u16() as u32;
    if kind != KIND_SEALED_CONTENT {
        return Err(SealedContentError::WrongKind { got: kind });
    }

    let content_id = first(required(event, "d")?, "d")?;
    if !is_lower_hex(content_id, 64) {
        return Err(SealedContentError::InvalidTag {
            tag: "d",
            reason: "must be 64 lowercase hex chars",
        });
    }

    let paywall = required(event, "paywall")?;
    if paywall.len() < 3 {
        return Err(SealedContentError::InvalidTag {
            tag: "paywall",
            reason: "expected chainId, address, contentId",
        });
    }
    let chain_id: u64 = paywall[0]
        .parse()
        .map_err(|_| SealedContentError::InvalidTag {
            tag: "paywall",
            reason: "chainId must be a decimal integer",
        })?;
    let address = paywall[1].to_ascii_lowercase();
    if !address
        .strip_prefix("0x")
        .is_some_and(|hex| is_lower_hex(hex, 40))
    {
        return Err(SealedContentError::InvalidTag {
            tag: "paywall",
            reason: "address must be 0x + 40 hex chars",
        });
    }
    if paywall[2] != content_id {
        return Err(SealedContentError::ContentIdMismatch);
    }

    let seal_header = first(required(event, "seal")?, "seal")?;
    if seal_header.len() > MAX_SEAL_HEADER_LEN {
        return Err(SealedContentError::InvalidTag {
            tag: "seal",
            reason: "header too large",
        });
    }
    if !seal_header
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'='))
    {
        return Err(SealedContentError::InvalidTag {
            tag: "seal",
            reason: "must be standard base64",
        });
    }

    let blob_sha256 = first(required(event, "x")?, "x")?;
    if !is_lower_hex(blob_sha256, 64) {
        return Err(SealedContentError::InvalidTag {
            tag: "x",
            reason: "must be 64 lowercase hex chars",
        });
    }

    let url = first(required(event, "url")?, "url")?;
    if !is_http_url(url) {
        return Err(SealedContentError::InvalidTag {
            tag: "url",
            reason: "must be an http(s) URL",
        });
    }

    let price = match single(event, "price")? {
        None => None,
        Some(values) => {
            let amount = first(values, "price")?.parse::<u128>().map_err(|_| {
                SealedContentError::InvalidTag {
                    tag: "price",
                    reason: "amount must be a non-negative integer",
                }
            })?;
            let symbol = values.get(1).cloned().unwrap_or_default();
            Some((amount, symbol))
        }
    };

    let mime = single(event, "m")?
        .map(|v| first(v, "m").map(str::to_string))
        .transpose()?;
    let size = single(event, "size")?
        .map(|v| {
            first(v, "size")?
                .parse::<u64>()
                .map_err(|_| SealedContentError::InvalidTag {
                    tag: "size",
                    reason: "must be a non-negative integer",
                })
        })
        .transpose()?;
    let thumb = match single(event, "thumb")? {
        None => None,
        Some(v) => {
            let t = first(v, "thumb")?;
            if !is_http_url(t) {
                return Err(SealedContentError::InvalidTag {
                    tag: "thumb",
                    reason: "must be an http(s) URL",
                });
            }
            Some(t.to_string())
        }
    };

    let mut key_servers = Vec::new();
    for tag in event.tags.iter() {
        let values = tag.as_slice();
        if values.first().map(String::as_str) != Some("ks") {
            continue;
        }
        let u = first(&values[1..], "ks")?;
        if !is_http_url(u) {
            return Err(SealedContentError::InvalidTag {
                tag: "ks",
                reason: "must be an http(s) URL",
            });
        }
        if key_servers.len() == MAX_KEY_SERVER_HINTS {
            return Err(SealedContentError::InvalidTag {
                tag: "ks",
                reason: "too many key server hints",
            });
        }
        key_servers.push(u.to_string());
    }

    Ok(SealedContent {
        content_id: content_id.to_string(),
        chain_id,
        paywall: address,
        seal_header: seal_header.to_string(),
        blob_sha256: blob_sha256.to_string(),
        url: url.to_string(),
        price,
        mime,
        size,
        thumb,
        key_servers,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use nostr::{EventBuilder, Keys, Kind, Tag};

    const CID: &str = "0101010101010101010101010101010101010101010101010101010101010101";
    const SHA: &str = "abababababababababababababababababababababababababababababababab";

    fn event(tags: Vec<Vec<&str>>) -> Event {
        let tags = tags
            .into_iter()
            .map(|t| Tag::parse(t).expect("tag"))
            .collect::<Vec<_>>();
        EventBuilder::new(Kind::Custom(KIND_SEALED_CONTENT as u16), "teaser")
            .tags(tags)
            .sign_with_keys(&Keys::generate())
            .expect("sign")
    }

    fn valid_tags() -> Vec<Vec<&'static str>> {
        vec![
            vec!["d", CID],
            vec![
                "paywall",
                "8453",
                "0x1111111111111111111111111111111111111111",
                CID,
            ],
            vec!["seal", "AAEC+/=="],
            vec!["x", SHA],
            vec!["url", "https://blossom.example/abab"],
            vec!["price", "5000000", "USDC"],
            vec!["m", "video/mp4"],
            vec!["size", "1024"],
        ]
    }

    #[test]
    fn accepts_valid_event() {
        let parsed = parse_sealed_content(&event(valid_tags())).expect("valid");
        assert_eq!(parsed.chain_id, 8453);
        assert_eq!(parsed.content_id, CID);
        assert_eq!(parsed.price, Some((5_000_000, "USDC".into())));
        assert_eq!(parsed.size, Some(1024));
    }

    #[test]
    fn key_server_hints() {
        let mut tags = valid_tags();
        tags.push(vec!["ks", "https://keys-a.example"]);
        tags.push(vec!["ks", "http://127.0.0.1:2024"]);
        let parsed = parse_sealed_content(&event(tags.clone())).expect("valid");
        assert_eq!(
            parsed.key_servers,
            vec!["https://keys-a.example", "http://127.0.0.1:2024"]
        );
        tags.push(vec!["ks", "ftp://nope"]);
        assert!(parse_sealed_content(&event(tags)).is_err());
        assert!(parse_sealed_content(&event(valid_tags()))
            .expect("valid")
            .key_servers
            .is_empty());
    }

    #[test]
    fn rejects_content_id_mismatch() {
        let mut tags = valid_tags();
        tags[1] = vec![
            "paywall",
            "8453",
            "0x1111111111111111111111111111111111111111",
            SHA,
        ];
        assert_eq!(
            parse_sealed_content(&event(tags)),
            Err(SealedContentError::ContentIdMismatch)
        );
    }

    #[test]
    fn rejects_missing_seal() {
        let tags = valid_tags()
            .into_iter()
            .filter(|t| t[0] != "seal")
            .collect();
        assert_eq!(
            parse_sealed_content(&event(tags)),
            Err(SealedContentError::MissingTag("seal"))
        );
    }

    #[test]
    fn rejects_duplicate_paywall() {
        let mut tags = valid_tags();
        tags.push(vec![
            "paywall",
            "1",
            "0x2222222222222222222222222222222222222222",
            CID,
        ]);
        assert_eq!(
            parse_sealed_content(&event(tags)),
            Err(SealedContentError::DuplicateTag("paywall"))
        );
    }

    #[test]
    fn rejects_bad_address_and_url() {
        let mut tags = valid_tags();
        tags[1] = vec!["paywall", "8453", "0x1234", CID];
        assert!(matches!(
            parse_sealed_content(&event(tags)),
            Err(SealedContentError::InvalidTag { tag: "paywall", .. })
        ));
        let mut tags = valid_tags();
        tags[4] = vec!["url", "ftp://x"];
        assert!(matches!(
            parse_sealed_content(&event(tags)),
            Err(SealedContentError::InvalidTag { tag: "url", .. })
        ));
    }

    #[test]
    fn rejects_wrong_kind() {
        let ev = EventBuilder::new(Kind::Custom(1), "x")
            .sign_with_keys(&Keys::generate())
            .expect("sign");
        assert_eq!(
            parse_sealed_content(&ev),
            Err(SealedContentError::WrongKind { got: 1 })
        );
    }
}
