//! The delegation that lets a throwaway key sign a live's heads: the repository's own owner attestation (NIP-OA).
//!
//! The account key signs, once, at go-live: "this key may speak for me between T0 and T1". On the wire it is the four
//! strings of an `auth` tag, `["auth", "<account>", "created_at>T0&created_at<T1", "<signature>"]`, signed over
//! `SHA-256("nostr:agent-auth:" + <key> + ":" + <conditions>)` (`buzz_sdk::nip_oa`, the same one agents use).
//!
//! The relay accepts it only when the account is the person who signed the request, the conditions are exactly those two
//! clauses (a `kind=` clause is **refused**, because the relay does not evaluate it and must not look as if it did), the
//! window is short enough, it has not ended and does not start in the future, and the key is not the account's own.
//! (docs/next-version/LIVE-VIDEO.md, 3.15.) Pure: the clock is passed in.

use axum::http::StatusCode;
use nostr::PublicKey;

use super::refusal::Refusal;

/// A start time more than this many seconds ahead of the server's clock is refused.
pub const START_SLACK_SECS: u64 = 60;

/// A delegation that passed every check.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Delegation {
    /// The account that authorised the key.
    pub account: [u8; 32],
    /// The throwaway key.
    pub key: [u8; 32],
    /// Requests and heads must be signed strictly after this (seconds).
    pub t0: u64,
    /// ... and strictly before this (seconds).
    pub t1: u64,
    /// The four strings as compact JSON: what viewers are given to check themselves.
    pub tag: String,
}

impl Delegation {
    /// Whether `created_at` (seconds) is inside the window: strictly after `t0` and strictly before `t1`.
    pub fn covers(&self, created_at: u64) -> bool {
        created_at > self.t0 && created_at < self.t1
    }
}

/// Read `created_at>T0&created_at<T1` and nothing else. Numbers are canonical decimals (checked by the attestation
/// reader first), so a plain parse is exact.
fn window_of(conditions: &str) -> Option<(u64, u64)> {
    let rest = conditions.strip_prefix("created_at>")?;
    let (t0, t1) = rest.split_once("&created_at<")?;
    if t1.contains('&') || t0.contains('&') {
        return None;
    }
    Some((t0.parse().ok()?, t1.parse().ok()?))
}

/// Check a delegation sent by `signer` (the NIP-98 signer of the request) for the key `key_hex`, at `now_secs`.
///
/// `auth` is the four strings of the tag. `key_max_secs` is the longest window allowed.
pub fn check(
    auth: &[String],
    key_hex: &str,
    signer: &PublicKey,
    now_secs: u64,
    key_max_secs: u64,
) -> Result<Delegation, Refusal> {
    if auth.len() != 4 {
        return Err(Refusal::bad(
            "The permission for this live is not complete. Start the live again.",
        ));
    }
    let key = PublicKey::from_hex(key_hex)
        .map_err(|_| Refusal::bad("The key for this live is not valid. Start the live again."))?;
    if key == *signer {
        return Err(Refusal::bad(
            "A live must be signed by a key made for it, not by your account key.",
        ));
    }
    let json = serde_json::to_string(auth)
        .map_err(|_| Refusal::bad("The permission for this live is not valid."))?;
    let owner = buzz_sdk::nip_oa::verify_auth_tag(&json, &key).map_err(|_| {
        Refusal::bad("The permission for this live is not valid for its key. Start the live again.")
    })?;
    if owner != *signer {
        return Err(Refusal::forbidden(
            "The permission for this live was signed by another account.",
        ));
    }
    let (t0, t1) = window_of(&auth[2]).ok_or_else(|| {
        Refusal::bad("The permission for this live may say only when it starts and when it ends.")
    })?;
    if t1 <= t0 {
        return Err(Refusal::bad(
            "The permission for this live ends before it starts.",
        ));
    }
    if t1 - t0 > key_max_secs {
        return Err(Refusal::bad(format!(
            "The permission for this live may last at most {key_max_secs} seconds."
        )));
    }
    if t0 > now_secs.saturating_add(START_SLACK_SECS) {
        return Err(Refusal::bad(
            "The permission for this live starts in the future. Check that this device's clock is right.",
        ));
    }
    if t1 <= now_secs {
        return Err(Refusal::new(
            StatusCode::BAD_REQUEST,
            "The permission for this live has already run out. Start the live again.",
        ));
    }
    Ok(Delegation {
        account: owner.to_bytes(),
        key: key.to_bytes(),
        t0,
        t1,
        tag: json,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use nostr::Keys;

    const NOW: u64 = 1_800_000_000;

    fn tag(account: &Keys, key: &PublicKey, conditions: &str) -> Vec<String> {
        let json = buzz_sdk::nip_oa::compute_auth_tag(account, key, conditions).expect("tag");
        serde_json::from_str(&json).expect("four strings")
    }

    fn good(account: &Keys, key: &Keys) -> Vec<String> {
        tag(
            account,
            &key.public_key(),
            &format!("created_at>{}&created_at<{}", NOW - 10, NOW + 3_600),
        )
    }

    fn run(auth: &[String], key: &Keys, signer: &Keys) -> Result<Delegation, Refusal> {
        check(
            auth,
            &key.public_key().to_hex(),
            &signer.public_key(),
            NOW,
            7_200,
        )
    }

    #[test]
    fn a_good_delegation_is_accepted_and_covers_its_window_only() {
        let (account, key) = (Keys::generate(), Keys::generate());
        let got = run(&good(&account, &key), &key, &account).expect("accepted");
        assert_eq!(got.account, account.public_key().to_bytes());
        assert_eq!(got.key, key.public_key().to_bytes());
        assert!(got.covers(NOW));
        assert!(!got.covers(got.t0), "the start is not inside");
        assert!(!got.covers(got.t1), "the end is not inside");
        assert!(!got.covers(got.t1 + 1));
    }

    #[test]
    fn signed_by_another_account_is_refused() {
        let (account, other, key) = (Keys::generate(), Keys::generate(), Keys::generate());
        let refused = run(&good(&other, &key), &key, &account).expect_err("refused");
        assert_eq!(refused.status, StatusCode::FORBIDDEN);
    }

    #[test]
    fn the_account_key_cannot_be_the_live_key() {
        let account = Keys::generate();
        let auth = vec![
            "auth".to_owned(),
            account.public_key().to_hex(),
            format!("created_at>{}&created_at<{}", NOW - 1, NOW + 60),
            "0".repeat(128),
        ];
        let refused = run(&auth, &account, &account).expect_err("refused");
        assert_eq!(refused.status, StatusCode::BAD_REQUEST);
        assert!(refused.message.contains("key made for it"));
    }

    #[test]
    fn a_signature_for_another_key_is_refused() {
        let (account, key, other) = (Keys::generate(), Keys::generate(), Keys::generate());
        let wrong_key = tag(
            &account,
            &other.public_key(),
            &format!("created_at>{}&created_at<{}", NOW - 10, NOW + 3_600),
        );
        let refused = run(&wrong_key, &key, &account).expect_err("no");
        assert_eq!(refused.status, StatusCode::BAD_REQUEST);
    }

    #[test]
    fn extra_clauses_are_refused() {
        let (account, key) = (Keys::generate(), Keys::generate());
        for conditions in [
            format!("created_at>{}&created_at<{}&kind=24401", NOW - 1, NOW + 60),
            format!("kind=24401&created_at>{}&created_at<{}", NOW - 1, NOW + 60),
            format!(
                "created_at>{}&created_at<{}&created_at<{}",
                NOW - 1,
                NOW + 60,
                NOW + 90
            ),
            format!("created_at<{}&created_at>{}", NOW + 60, NOW - 1),
            format!("created_at>{}", NOW - 1),
            String::new(),
        ] {
            let auth = tag(&account, &key.public_key(), &conditions);
            let refused = run(&auth, &key, &account).expect_err(&conditions);
            assert_eq!(refused.status, StatusCode::BAD_REQUEST, "{conditions}");
        }
    }

    #[test]
    fn a_kind_clause_is_not_trusted() {
        // The relay does not evaluate `kind=`: it must refuse the clause, not accept it as if it limited anything.
        let (account, key) = (Keys::generate(), Keys::generate());
        let auth = tag(
            &account,
            &key.public_key(),
            &format!("kind=24401&created_at>{}&created_at<{}", NOW - 1, NOW + 60),
        );
        assert!(run(&auth, &key, &account).is_err());
    }

    #[test]
    fn a_window_over_the_limit_is_refused_and_the_limit_itself_is_allowed() {
        let (account, key) = (Keys::generate(), Keys::generate());
        let long = tag(
            &account,
            &key.public_key(),
            &format!("created_at>{}&created_at<{}", NOW - 10, NOW - 10 + 7_201),
        );
        assert!(run(&long, &key, &account).is_err());
        let exact = tag(
            &account,
            &key.public_key(),
            &format!("created_at>{}&created_at<{}", NOW - 10, NOW - 10 + 7_200),
        );
        assert!(run(&exact, &key, &account).is_ok());
    }

    #[test]
    fn an_expired_or_future_or_backwards_window_is_refused() {
        let (account, key) = (Keys::generate(), Keys::generate());
        for (a, b) in [
            (NOW - 600, NOW - 1),
            (NOW - 600, NOW),
            (NOW + 61, NOW + 600),
            (NOW + 10, NOW + 5),
            (NOW + 10, NOW + 10),
        ] {
            let auth = tag(
                &account,
                &key.public_key(),
                &format!("created_at>{a}&created_at<{b}"),
            );
            assert!(run(&auth, &key, &account).is_err(), "{a}..{b}");
        }
        let soon = tag(
            &account,
            &key.public_key(),
            &format!("created_at>{}&created_at<{}", NOW + 60, NOW + 600),
        );
        assert!(run(&soon, &key, &account).is_ok(), "a minute of slack");
    }

    #[test]
    fn a_wrong_number_of_parts_or_a_bad_key_is_refused() {
        let (account, key) = (Keys::generate(), Keys::generate());
        let mut auth = good(&account, &key);
        auth.pop();
        assert!(run(&auth, &key, &account).is_err());
        let ok = good(&account, &key);
        assert!(check(&ok, "zz", &account.public_key(), NOW, 7_200).is_err());
    }
}
