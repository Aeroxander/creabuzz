//! Delay mode through the whole request path: a scripted chain, real signatures, the router.

use super::*;
use crate::test_chain::FakeChain;
use std::sync::atomic::{AtomicU64, Ordering};

const START: u64 = 1_000_000;

fn manual_clock(start_secs: u64) -> (Arc<AtomicU64>, Clock) {
    let now = Arc::new(AtomicU64::new(start_secs * 1000));
    let reader = now.clone();
    (now, Arc::new(move || reader.load(Ordering::SeqCst)))
}

/// A server on the scripted chain with the delay rule and the manual clock.
fn delay_server(secs: u64, chain: &Arc<FakeChain>, clock: Clock) -> AppState {
    let (master, _) = ibe::generate_key_pair(&mut rand::thread_rng());
    let confirm = Confirm::delay(secs);
    let config = Config {
        service_id: ObjectID::random(),
        chain_id: CHAIN,
        paywalls: vec![EvmAddress::parse(PAYWALL).expect("addr")],
        confirm: confirm.clone(),
    };
    let rpc: Arc<dyn JsonRpc> = chain.clone();
    let verifier = RpcSignatureVerifier::from_transport(rpc.clone());
    AppState::new(config, master, rpc, verifier)
        .with_confirmer(Confirmer::new(confirm).with_clock(clock))
}

async fn ask(
    state: &AppState,
    buyer: &Buyer,
    cids: &[[u8; CONTENT_ID_LENGTH]],
) -> Result<(), KeyServerError> {
    let req = signed_request(&KeyRequestSession::new(), buyer, cids);
    fetch_key(state, &req, NOW, None).await.map(|_| ())
}

fn calls(chain: &FakeChain) -> Vec<String> {
    chain.calls.lock().expect("lock").clone()
}

#[tokio::test]
async fn a_purchase_is_refused_as_confirming_until_a_block_that_old_exists_and_then_served() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let chain = Arc::new(FakeChain::nine_a_second(900, START));
    let t = chain.time_at(900); // the purchase block is the head
    chain.pay(&buyer.address, cid, 900);
    let (now, clock) = manual_clock(t + 10);
    let state = delay_server(30, &chain, clock);

    // Ten seconds after the purchase, the head is the purchase block: refused, but told it is only waiting.
    match ask(&state, &buyer, &[cid]).await {
        Err(KeyServerError::Confirming(ids, wait)) => {
            assert_eq!(ids, vec![hex::encode(cid)]);
            assert_eq!(wait, 32);
        }
        other => panic!("expected Confirming, got {other:?}"),
    }
    // Blocks keep coming, but the newest one that is 30 s old is still before the purchase.
    chain.set_head(900 + 22 * 9);
    now.store((t + 22) * 1000, Ordering::SeqCst);
    assert!(matches!(
        ask(&state, &buyer, &[cid]).await,
        Err(KeyServerError::Confirming(..))
    ));
    // Forty-four seconds on, a block from the purchase's own second is 30 s old: served.
    chain.set_head(900 + 44 * 9);
    now.store((t + 44) * 1000, Ordering::SeqCst);
    ask(&state, &buyer, &[cid]).await.expect("served");
    // A stranger is never told it is only waiting.
    let stranger = Buyer::new(8);
    assert!(matches!(
        ask(&state, &stranger, &[cid]).await,
        Err(KeyServerError::NoAccess(_))
    ));
}

#[tokio::test]
async fn on_a_quiet_chain_the_purchase_is_served_once_the_head_itself_is_old_enough() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let chain = Arc::new(FakeChain::nine_a_second(900, START));
    let t = chain.time_at(900);
    chain.pay(&buyer.address, cid, 900);
    let (now, clock) = manual_clock(t + 10);
    let state = delay_server(30, &chain, clock);
    assert!(matches!(
        ask(&state, &buyer, &[cid]).await,
        Err(KeyServerError::Confirming(..))
    ));
    // No block has been made since: after the delay of wall time the head is old enough to count.
    now.store((t + 30) * 1000, Ordering::SeqCst);
    ask(&state, &buyer, &[cid]).await.expect("served at 30 s");
    assert_eq!(chain.head(), 900, "no block was made meanwhile");
}

#[tokio::test]
async fn a_stuck_node_does_not_release_a_purchase_by_looking_idle() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let chain = Arc::new(FakeChain::nine_a_second(900, START));
    let t = chain.time_at(900);
    chain.pay(&buyer.address, cid, 900);
    chain.syncing.store(true, Ordering::SeqCst);
    let state = delay_server(30, &chain, manual_clock(t + 300).1);
    // Not "confirming" (the buyer would wait for nothing) and not served: a node failure.
    assert!(matches!(
        ask(&state, &buyer, &[cid]).await,
        Err(KeyServerError::Upstream(_))
    ));
}

#[tokio::test]
async fn a_jump_of_the_chains_clock_does_not_release_a_purchase_early() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let t0 = START + 10_000;
    // The purchase is block 100 (time t0); the next block says it is an hour later.
    let chain = Arc::new(FakeChain::new(101, move |n| t0 - 100u64.saturating_sub(n)));
    chain.set_time(101, t0 + 3600);
    chain.pay(&buyer.address, cid, 100);
    let (now, clock) = manual_clock(t0 + 2);
    let state = delay_server(30, &chain, clock);
    assert!(matches!(
        ask(&state, &buyer, &[cid]).await,
        Err(KeyServerError::Confirming(..))
    ));
    now.store((t0 + 32) * 1000, Ordering::SeqCst);
    ask(&state, &buyer, &[cid])
        .await
        .expect("served after 30 s of real time");
}

#[tokio::test]
async fn the_chosen_block_is_read_by_hash_and_a_replaced_block_is_a_node_failure() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let chain = Arc::new(FakeChain::nine_a_second(900, START));
    let t = chain.time_at(900);
    chain.pay(&buyer.address, cid, 100);
    let state = delay_server(30, &chain, manual_clock(t + 300).1);
    ask(&state, &buyer, &[cid]).await.expect("served");
    // The read was made on the head's hash, in the form the node takes as a block.
    assert_eq!(calls(&chain), vec![chain.hash_of(900)]);
    // The block is replaced between choosing it and reading it: the node answers an error, never another block.
    chain.salt.store(2, Ordering::SeqCst);
    assert!(matches!(
        ask(&state, &buyer, &[cid]).await,
        Err(KeyServerError::Upstream(_))
    ));
}

#[tokio::test]
async fn every_content_id_of_a_request_is_read_at_the_same_block_and_the_head_is_read_once() {
    let buyer = Buyer::new(7);
    let cids: Vec<_> = (1..=3u8).map(|n| [n; CONTENT_ID_LENGTH]).collect();
    let chain = Arc::new(FakeChain::nine_a_second(900, START));
    let t = chain.time_at(900);
    let state = delay_server(30, &chain, manual_clock(t + 300).1);
    // Nobody paid: three refusals, one look at the newest block to tell waiting from refusal.
    assert!(matches!(
        ask(&state, &buyer, &cids).await,
        Err(KeyServerError::NoAccess(ids)) if ids.len() == 3
    ));
    let h = chain.hash_of(900);
    assert_eq!(
        calls(&chain),
        vec![h.clone(), "latest".to_string(), h.clone(), h]
    );
    assert_eq!(chain.head_reads.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn a_delay_of_zero_reads_the_newest_block_with_no_head_read_and_no_second_look() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    let chain = Arc::new(FakeChain::nine_a_second(900, START));
    let state = delay_server(0, &chain, manual_clock(START).1);
    assert!(matches!(
        ask(&state, &buyer, &[cid]).await,
        Err(KeyServerError::NoAccess(_))
    ));
    assert_eq!(calls(&chain), vec!["latest".to_string()]);
    assert_eq!(chain.head_reads.load(Ordering::SeqCst), 0);
    assert_eq!(chain.syncing_reads.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_head_that_cannot_be_read_is_a_node_failure_that_names_no_node() {
    let buyer = Buyer::new(7);
    let chain = Arc::new(FakeChain::nine_a_second(900, START));
    chain.fail_blocks.store(true, Ordering::SeqCst);
    let state = delay_server(30, &chain, manual_clock(START).1);
    let err = ask(&state, &buyer, &[[1u8; CONTENT_ID_LENGTH]])
        .await
        .expect_err("refused");
    assert!(matches!(err, KeyServerError::Upstream(_)));
    assert_eq!(
        err.to_string(),
        "The server could not check your backing right now; try again shortly."
    );
}

#[tokio::test]
async fn the_wait_and_the_words_of_a_refusal_come_from_the_delay() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    for (secs, want, words) in [
        (
            30,
            32,
            "Your backing is not confirmed yet; try again in about 32 seconds.",
        ),
        (
            3600,
            90,
            "Your backing is not confirmed yet; try again in about 90 seconds.",
        ),
    ] {
        let chain = Arc::new(FakeChain::nine_a_second(900, START));
        chain.pay(&buyer.address, cid, 900);
        // The head was made a moment ago: the purchase is not old enough, whatever the delay.
        let state = delay_server(secs, &chain, manual_clock(chain.time_at(900)).1);
        let app = router(state);
        let (status, headers, text) = post(
            &app,
            "/v1/fetch_key",
            key_body(&buyer, &[cid]),
            "10.0.0.1",
            None,
        )
        .await;
        let body = json(&text);
        assert_eq!(status, StatusCode::FORBIDDEN, "{text}");
        assert_eq!(body["state"], "confirming");
        assert_eq!(body["retry_after_secs"], want);
        assert_eq!(headers["retry-after"], want.to_string());
        assert_eq!(body["error"], words);
    }
}

#[tokio::test]
async fn a_contract_younger_than_the_read_block_is_confirming_for_a_buyer_and_no_access_for_a_stranger(
) {
    let buyer = Buyer::new(7);
    let stranger = Buyer::new(8);
    let cid = [1u8; CONTENT_ID_LENGTH];
    for tag_mode in [false, true] {
        let chain = Arc::new(FakeChain::nine_a_second(900, START));
        let t = chain.time_at(900);
        // The contract was deployed in block 880 and the purchase is the head: what the rule reads holds no contract.
        chain.deployed_from.store(880, Ordering::SeqCst);
        chain.pay(&buyer.address, cid, 900);
        let state = if tag_mode {
            chain.safe_lag.store(100, Ordering::SeqCst);
            tag_server(&chain)
        } else {
            delay_server(30, &chain, manual_clock(t + 1).1)
        };
        assert!(
            matches!(
                ask(&state, &buyer, &[cid]).await,
                Err(KeyServerError::Confirming(..))
            ),
            "tag mode {tag_mode}"
        );
        assert!(
            matches!(
                ask(&state, &stranger, &[cid]).await,
                Err(KeyServerError::NoAccess(_))
            ),
            "tag mode {tag_mode}"
        );
    }
}

fn tag_server(chain: &Arc<FakeChain>) -> AppState {
    let (master, _) = ibe::generate_key_pair(&mut rand::thread_rng());
    let config = Config {
        service_id: ObjectID::random(),
        chain_id: CHAIN,
        paywalls: vec![EvmAddress::parse(PAYWALL).expect("addr")],
        confirm: Confirm::Tag("safe".into()),
    };
    let rpc: Arc<dyn JsonRpc> = chain.clone();
    let verifier = RpcSignatureVerifier::from_transport(rpc.clone());
    AppState::new(config, master, rpc, verifier)
}

#[tokio::test]
async fn an_address_with_no_contract_is_still_a_loud_failure_in_both_modes() {
    let buyer = Buyer::new(7);
    let cid = [1u8; CONTENT_ID_LENGTH];
    for secs_or_tag in [Some(30), None] {
        let chain = Arc::new(FakeChain::nine_a_second(900, START));
        chain.deployed_from.store(u64::MAX, Ordering::SeqCst); // there is no contract
        let state = match secs_or_tag {
            Some(secs) => delay_server(secs, &chain, manual_clock(chain.time_at(900) + 1).1),
            None => tag_server(&chain),
        };
        assert!(
            matches!(
                ask(&state, &buyer, &[cid]).await,
                Err(KeyServerError::Upstream(_))
            ),
            "{secs_or_tag:?}"
        );
    }
}
