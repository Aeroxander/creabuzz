use super::*;
use crate::test_chain::FakeChain;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};

const START: u64 = 1_000_000;

/// A clock the test moves by hand, in milliseconds.
fn manual_clock(start_secs: u64) -> (Arc<AtomicU64>, Clock) {
    let now = Arc::new(AtomicU64::new(start_secs * 1000));
    let reader = now.clone();
    (now, Arc::new(move || reader.load(Ordering::SeqCst)))
}

fn delay(secs: u64) -> Confirm {
    Confirm::delay(secs)
}

/// The block number the confirmer chose, or the error.
async fn chosen_number(c: &Confirmer, chain: &FakeChain) -> Result<u64, KeyServerError> {
    match c.selector(chain).await? {
        BlockSelector::Hash(h) => Ok(chain.number_of(&h).expect("a hash of this chain")),
        other => panic!("expected a hash, got {other:?}"),
    }
}

/// What the rule means, by reading every block: the greatest block at or below `target`.
fn linear_scan(chain: &FakeChain, target: u64) -> Option<u64> {
    (0..=chain.head())
        .rev()
        .find(|n| chain.time_at(*n) <= target)
}

#[tokio::test]
async fn the_answer_is_the_greatest_block_at_or_below_the_target_for_every_delay() {
    for head in [5000, 5004, 5008] {
        for secs in 1..=120u64 {
            let chain = FakeChain::nine_a_second(head, START);
            let wall = chain.time_at(head); // the head is brand new: not idle
            let (_, clock) = manual_clock(wall);
            let c = Confirmer::new(delay(secs)).with_clock(clock);
            let target = wall - secs;
            let want = linear_scan(&chain, target).expect("a block");
            let got = chosen_number(&c, &chain).await.expect("answer");
            assert_eq!(got, want, "head {head}, delay {secs}");
            assert!(chain.time_at(got) <= target);
            assert!(
                chain.time_at(got + 1) > target,
                "the very next block is above the target"
            );
        }
    }
}

#[tokio::test]
async fn a_moving_head_is_followed_with_the_answer_of_the_last_refresh_as_the_seed() {
    let chain = FakeChain::nine_a_second(2000, START);
    let (now, clock) = manual_clock(chain.time_at(2000));
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let mut reads = Vec::new();
    for step in 0..40u64 {
        let head = 2000 + step * 9; // one second of blocks per step
        chain.set_head(head);
        now.store(chain.time_at(head) * 1000, Ordering::SeqCst);
        let before = chain.block_reads.load(Ordering::SeqCst);
        let got = chosen_number(&c, &chain).await.expect("answer");
        reads.push(chain.block_reads.load(Ordering::SeqCst) - before);
        assert_eq!(
            got,
            linear_scan(&chain, chain.time_at(head) - 30).expect("block"),
            "step {step}"
        );
    }
    // Once the rate is measured and the last answer is the seed, a refresh is a handful of reads.
    assert!(
        reads[5..].iter().all(|r| *r <= 6),
        "reads per refresh: {reads:?}"
    );
}

#[tokio::test]
async fn a_huge_chain_and_a_wrong_rate_cost_at_most_24_reads_and_never_answer_above_the_target() {
    // 100 million blocks at 300 a second, while the seed assumes nine.
    let head = 100_000_000u64;
    let chain = FakeChain::new(head, |n| 1000 + n / 300);
    let wall = chain.time_at(head);
    let (_, clock) = manual_clock(wall);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let got = chosen_number(&c, &chain).await.expect("answer");
    let reads = chain.block_reads.load(Ordering::SeqCst);
    assert!(reads <= MAX_PROBES as usize, "{reads} reads");
    assert!(
        chain.time_at(got) <= wall - 30,
        "answered a block above the target"
    );
    // And it is a block verified by reading it, not a guess.
    assert!(chain.numbers_read.lock().expect("lock").contains(&got));
}

#[tokio::test]
async fn a_search_that_runs_out_of_reads_answers_the_best_block_it_has_verified() {
    // Blocks after `edge` all carry the head's time: the walk down from the seed needs 23 doublings.
    let head = 100_000_000u64;
    let edge = head - 5_000_000;
    let chain = FakeChain::new(head, move |n| if n > edge { 2000 } else { 1000 });
    let (_, clock) = manual_clock(2000);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let got = chosen_number(&c, &chain).await.expect("answer");
    assert_eq!(
        chain.block_reads.load(Ordering::SeqCst),
        MAX_PROBES as usize
    );
    assert!(got <= edge && chain.time_at(got) <= 1970);
    assert!(chain.numbers_read.lock().expect("lock").contains(&got));
}

#[tokio::test]
async fn a_search_with_no_verified_block_is_a_node_failure_not_block_zero() {
    // Only blocks 0 to 10 are old enough: 27 doublings away, and the cap is 24.
    let head = 100_000_000u64;
    let chain = FakeChain::new(head, |n| if n <= 10 { 0 } else { 2000 });
    let (_, clock) = manual_clock(2000);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let err = chosen_number(&c, &chain).await.expect_err("no answer");
    assert!(matches!(err, KeyServerError::Upstream(_)), "{err:?}");
    assert_eq!(
        chain.block_reads.load(Ordering::SeqCst),
        MAX_PROBES as usize
    );
    assert!(
        !chain.numbers_read.lock().expect("lock").contains(&0),
        "block 0 was never read, so it must not be the answer"
    );
}

#[tokio::test]
async fn fifty_requests_at_once_cost_one_head_read() {
    let chain = Arc::new(FakeChain::nine_a_second(3000, START));
    chain.head_delay_ms.store(40, Ordering::SeqCst);
    let (_, clock) = manual_clock(chain.time_at(3000));
    let c = Arc::new(Confirmer::new(delay(30)).with_clock(clock));
    let mut tasks = Vec::new();
    for _ in 0..50 {
        let (c, chain) = (c.clone(), chain.clone());
        tasks.push(tokio::spawn(async move { c.selector(&*chain).await }));
    }
    let mut answers = Vec::new();
    for t in tasks {
        answers.push(t.await.expect("task").expect("answer"));
    }
    assert_eq!(chain.head_reads.load(Ordering::SeqCst), 1);
    assert!(
        answers.windows(2).all(|w| w[0] == w[1]),
        "everyone got the same block"
    );
}

#[tokio::test]
async fn the_head_is_read_again_only_after_the_refresh_interval() {
    let chain = FakeChain::nine_a_second(3000, START);
    let (now, clock) = manual_clock(chain.time_at(3000));
    let base = now.load(Ordering::SeqCst);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let reads = || chain.head_reads.load(Ordering::SeqCst);
    c.selector(&chain).await.expect("first");
    assert_eq!(reads(), 1);
    now.store(base + 499, Ordering::SeqCst);
    c.selector(&chain).await.expect("cached");
    assert_eq!(reads(), 1, "499 ms is inside the 500 ms interval");
    now.store(base + 500, Ordering::SeqCst);
    c.selector(&chain).await.expect("refreshed");
    assert_eq!(reads(), 2, "500 ms is the end of the interval");
}

#[tokio::test]
async fn a_failing_node_serves_the_last_good_block_for_a_minute_and_then_fails_closed() {
    let chain = FakeChain::nine_a_second(3000, START);
    let (now, clock) = manual_clock(chain.time_at(3000));
    let base = now.load(Ordering::SeqCst);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let good = c.selector(&chain).await.expect("first");
    chain.fail_blocks.store(true, Ordering::SeqCst);
    for ms in [600, 20_000, 59_999, 60_000] {
        now.store(base + ms, Ordering::SeqCst);
        assert_eq!(
            c.selector(&chain).await.expect("stale answer"),
            good,
            "{ms} ms after"
        );
    }
    now.store(base + 60_001, Ordering::SeqCst);
    assert!(matches!(
        c.selector(&chain).await,
        Err(KeyServerError::Upstream(_))
    ));
    // A node that comes back is used at once.
    chain.fail_blocks.store(false, Ordering::SeqCst);
    now.store(base + 61_000, Ordering::SeqCst);
    c.selector(&chain).await.expect("recovered");
}

#[tokio::test]
async fn a_failing_node_is_not_asked_again_inside_the_refresh_interval() {
    let chain = FakeChain::nine_a_second(3000, START);
    let (now, clock) = manual_clock(chain.time_at(3000));
    let base = now.load(Ordering::SeqCst);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    c.selector(&chain).await.expect("first");
    chain.fail_blocks.store(true, Ordering::SeqCst);
    now.store(base + 600, Ordering::SeqCst);
    for _ in 0..10 {
        c.selector(&chain).await.expect("stale");
    }
    assert_eq!(
        chain.head_reads.load(Ordering::SeqCst),
        2,
        "one failed retry, not ten"
    );
}

#[tokio::test]
async fn an_idle_chain_releases_the_head_after_the_delay_of_wall_time_with_no_new_block() {
    let chain = FakeChain::nine_a_second(900, START);
    let t = chain.time_at(900);
    // Head five minutes old: the purchase block is the head and is released at once.
    let (_, clock) = manual_clock(t + 300);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    assert_eq!(chosen_number(&c, &chain).await.expect("answer"), 900);

    // Head ten seconds old: not yet; an older block is read instead.
    let (now, clock) = manual_clock(t + 10);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let early = chosen_number(&c, &chain).await.expect("answer");
    assert!(early < 900 && chain.time_at(early) <= t - 30);
    // 29 s: still not. 30 s: the head itself is 30 s old, nothing newer exists, so it is released.
    now.store((t + 29) * 1000, Ordering::SeqCst);
    assert!(chosen_number(&c, &chain).await.expect("answer") < 900);
    now.store((t + 30) * 1000, Ordering::SeqCst);
    assert_eq!(chosen_number(&c, &chain).await.expect("answer"), 900);
}

#[tokio::test]
async fn a_stalled_node_is_not_an_idle_chain() {
    let chain = FakeChain::nine_a_second(900, START);
    let t = chain.time_at(900);
    let wall = t + 300;
    let make = |confirm: Confirm| Confirmer::new(confirm).with_clock(manual_clock(wall).1);

    // The node says it is still syncing.
    chain.syncing.store(true, Ordering::SeqCst);
    let err = chosen_number(&make(delay(30)), &chain)
        .await
        .expect_err("syncing");
    assert!(matches!(err, KeyServerError::Upstream(_)));
    chain.syncing.store(false, Ordering::SeqCst);
    assert_eq!(chain.syncing_reads.load(Ordering::SeqCst), 1);

    // A second node two minutes ahead: this one is stuck.
    let ahead = Arc::new(FakeChain::new(1000, move |_| t + 120));
    let c = make(delay(30)).with_check_rpc(ahead.clone());
    assert!(matches!(
        chosen_number(&c, &chain).await,
        Err(KeyServerError::Upstream(_))
    ));
    // Twenty seconds ahead is inside the 30 s allowance: released.
    let near = Arc::new(FakeChain::new(1000, move |_| t + 20));
    let c = make(delay(30)).with_check_rpc(near);
    assert_eq!(chosen_number(&c, &chain).await.expect("alive"), 900);
    // A second node that cannot be read is not evidence of anything: fail closed.
    let down = Arc::new(FakeChain::new(1000, move |_| t));
    down.fail_blocks.store(true, Ordering::SeqCst);
    let c = make(delay(30)).with_check_rpc(down);
    assert!(matches!(
        chosen_number(&c, &chain).await,
        Err(KeyServerError::Upstream(_))
    ));

    // A hard limit on the head's age below its age: fail closed; with the limit off the same node is released.
    let limited = Confirm::Delay {
        secs: 30,
        refresh_ms: 500,
        max_head_age_secs: 60,
        check_rpc: None,
        max_head_lag_secs: 30,
    };
    assert!(matches!(
        chosen_number(&make(limited), &chain).await,
        Err(KeyServerError::Upstream(_))
    ));
    assert_eq!(
        chosen_number(&make(delay(30)), &chain).await.expect("off"),
        900
    );
}

#[tokio::test]
async fn a_head_whose_time_jumped_ahead_does_not_shorten_the_real_delay() {
    let t0 = START + 10_000;
    // One block a second up to the purchase block 100 (time t0); block 101 carries a time an hour ahead.
    let chain = FakeChain::new(101, move |n| t0 - 100u64.saturating_sub(n));
    chain.set_time(101, t0 + 3600);
    let (now, clock) = manual_clock(t0 + 2);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let got = chosen_number(&c, &chain).await.expect("answer");
    assert_eq!(
        got, 72,
        "the target is the wall clock minus 30 s, not the head's time minus 30 s"
    );
    assert!(got < 100, "the purchase block is not released");
    // After the delay of real time, the purchase block is.
    now.store((t0 + 32) * 1000, Ordering::SeqCst);
    assert_eq!(chosen_number(&c, &chain).await.expect("answer"), 100);
}

#[tokio::test]
async fn a_head_an_hour_ahead_of_the_wall_clock_uses_the_wall_clock() {
    let chain = FakeChain::nine_a_second(5000, START);
    let wall = chain.time_at(5000);
    chain.set_time(5000, wall + 3600);
    let (_, clock) = manual_clock(wall);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let got = chosen_number(&c, &chain).await.expect("answer");
    assert_eq!(got, linear_scan(&chain, wall - 30).expect("block"));
    assert!(chain.time_at(got) <= wall - 30);
}

#[tokio::test]
async fn a_chain_younger_than_the_delay_answers_the_genesis_block_after_reading_it() {
    let chain = FakeChain::new(5, |n| 100 + n);
    let (_, clock) = manual_clock(105);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    assert_eq!(chosen_number(&c, &chain).await.expect("genesis"), 0);
    assert!(
        chain.numbers_read.lock().expect("lock").contains(&0),
        "block 0 was read, and its time was above the target"
    );
    // A chain that is only the genesis block.
    let chain = FakeChain::new(0, |_| 100);
    let c = Confirmer::new(delay(30)).with_clock(manual_clock(105).1);
    assert_eq!(chosen_number(&c, &chain).await.expect("genesis"), 0);
    // When block 0 is old enough it is a real answer, found by the search.
    let chain = FakeChain::new(5, |n| if n == 0 { 50 } else { 100 + n });
    let c = Confirmer::new(delay(30)).with_clock(manual_clock(105).1);
    assert_eq!(chosen_number(&c, &chain).await.expect("block 0"), 0);
}

#[tokio::test]
async fn tag_mode_and_a_delay_of_zero_make_no_node_reads_at_all() {
    let chain = FakeChain::nine_a_second(3000, START);
    for (confirm, want) in [
        (Confirm::Tag("safe".into()), "safe"),
        (Confirm::Tag("finalized".into()), "finalized"),
        (Confirm::Tag("latest".into()), "latest"),
        (delay(0), "latest"),
    ] {
        let c = Confirmer::new(confirm);
        for _ in 0..3 {
            assert_eq!(
                c.selector(&chain).await.expect("tag"),
                BlockSelector::Tag(want.into())
            );
        }
    }
    assert_eq!(chain.head_reads.load(Ordering::SeqCst), 0);
    assert_eq!(chain.block_reads.load(Ordering::SeqCst), 0);
    assert_eq!(chain.syncing_reads.load(Ordering::SeqCst), 0);
}

#[test]
fn the_wait_a_client_is_told_follows_the_rule() {
    let wait = |confirm| Confirmer::new(confirm).retry_after_secs();
    assert_eq!(wait(delay(30)), 32);
    assert_eq!(wait(delay(1)), 3);
    assert_eq!(wait(delay(87)), 89);
    assert_eq!(wait(delay(88)), 90);
    assert_eq!(
        wait(delay(3600)),
        90,
        "never more than 90 s, however long the delay"
    );
    assert_eq!(
        wait(Confirm::Tag("safe".into())),
        CONFIRMING_RETRY_AFTER_SECS
    );
}

fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
    let map: HashMap<String, String> = pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    move |name| map.get(name).cloned()
}

fn parse(pairs: &[(&str, &str)]) -> Result<Confirm> {
    parse_confirm(&env(pairs))
}

#[test]
fn the_default_is_the_safe_tag_and_each_tag_is_accepted() {
    assert_eq!(parse(&[]).expect("default"), Confirm::Tag("safe".into()));
    assert_eq!(
        parse(&[("CREABUZZ_KS_CONFIRM", "tag")]).expect("tag"),
        Confirm::Tag("safe".into())
    );
    for tag in ["safe", "finalized", "latest"] {
        assert_eq!(
            parse(&[("CREABUZZ_KS_BLOCK_TAG", tag)]).expect("tag"),
            Confirm::Tag(tag.into())
        );
    }
    assert!(parse(&[("CREABUZZ_KS_BLOCK_TAG", "head")]).is_err());
    // An empty value is not a setting.
    assert_eq!(
        parse(&[
            ("CREABUZZ_KS_BLOCK_TAG", " "),
            ("CREABUZZ_KS_CONFIRM_DELAY_SECS", "")
        ])
        .expect("empty"),
        Confirm::Tag("safe".into())
    );
}

#[test]
fn delay_mode_reads_each_variable_with_its_default_and_its_bounds() {
    let d = |extra: &[(&str, &str)]| {
        let mut pairs = vec![("CREABUZZ_KS_CONFIRM", "delay")];
        pairs.extend_from_slice(extra);
        parse(&pairs)
    };
    assert_eq!(
        d(&[("CREABUZZ_KS_CONFIRM_DELAY_SECS", "30")]).expect("defaults"),
        Confirm::Delay {
            secs: 30,
            refresh_ms: 500,
            max_head_age_secs: 0,
            check_rpc: None,
            max_head_lag_secs: 30
        }
    );
    assert_eq!(
        d(&[
            ("CREABUZZ_KS_CONFIRM_DELAY_SECS", "3600"),
            ("CREABUZZ_KS_HEAD_REFRESH_MS", "50"),
            ("CREABUZZ_KS_MAX_HEAD_AGE_SECS", "20"),
            ("CREABUZZ_KS_CHECK_RPC_URL", "https://second.example/key"),
            ("CREABUZZ_KS_MAX_HEAD_LAG_SECS", "60"),
        ])
        .expect("all set"),
        Confirm::Delay {
            secs: 3600,
            refresh_ms: 50,
            max_head_age_secs: 20,
            check_rpc: Some("https://second.example/key".into()),
            max_head_lag_secs: 60
        }
    );
    // Bounds, each side.
    for (name, bad) in [
        ("CREABUZZ_KS_CONFIRM_DELAY_SECS", "3601"),
        ("CREABUZZ_KS_CONFIRM_DELAY_SECS", "-1"),
        ("CREABUZZ_KS_CONFIRM_DELAY_SECS", "soon"),
        ("CREABUZZ_KS_HEAD_REFRESH_MS", "49"),
        ("CREABUZZ_KS_HEAD_REFRESH_MS", "60001"),
        ("CREABUZZ_KS_MAX_HEAD_LAG_SECS", "0"),
        ("CREABUZZ_KS_MAX_HEAD_LAG_SECS", "3601"),
        ("CREABUZZ_KS_CHECK_RPC_URL", "ws://second.example"),
    ] {
        let err = d(&[("CREABUZZ_KS_CONFIRM_DELAY_SECS", "30"), (name, bad)])
            .expect_err(&format!("{name}={bad}"));
        assert!(err.to_string().contains(name), "{err}");
    }
    assert!(d(&[
        ("CREABUZZ_KS_HEAD_REFRESH_MS", "60000"),
        ("CREABUZZ_KS_CONFIRM_DELAY_SECS", "0")
    ])
    .is_ok());
    // Delay mode with no delay is a mistake, not `latest`.
    let err = d(&[]).expect_err("no delay");
    assert!(
        err.to_string().contains("CREABUZZ_KS_CONFIRM_DELAY_SECS"),
        "{err}"
    );
    assert!(parse(&[("CREABUZZ_KS_CONFIRM", "time")]).is_err());
}

#[test]
fn the_two_modes_cannot_be_mixed() {
    // A tag together with delay mode.
    let err = parse(&[
        ("CREABUZZ_KS_CONFIRM", "delay"),
        ("CREABUZZ_KS_CONFIRM_DELAY_SECS", "30"),
        ("CREABUZZ_KS_BLOCK_TAG", "safe"),
    ])
    .expect_err("tag with delay");
    assert!(err.to_string().contains("CREABUZZ_KS_BLOCK_TAG"), "{err}");
    // Any delay variable in tag mode, tag chosen explicitly or by default.
    for name in [
        "CREABUZZ_KS_CONFIRM_DELAY_SECS",
        "CREABUZZ_KS_HEAD_REFRESH_MS",
        "CREABUZZ_KS_MAX_HEAD_AGE_SECS",
        "CREABUZZ_KS_CHECK_RPC_URL",
        "CREABUZZ_KS_MAX_HEAD_LAG_SECS",
    ] {
        for mode in [None, Some("tag")] {
            let mut pairs = vec![(name, "30")];
            if let Some(m) = mode {
                pairs.push(("CREABUZZ_KS_CONFIRM", m));
            }
            let err = parse(&pairs).expect_err(name);
            assert!(err.to_string().contains(name), "{name}: {err}");
        }
    }
}

#[test]
fn a_delay_of_zero_reads_latest_and_refuses_settings_that_could_never_act() {
    let zero = [
        ("CREABUZZ_KS_CONFIRM", "delay"),
        ("CREABUZZ_KS_CONFIRM_DELAY_SECS", "0"),
    ];
    assert_eq!(parse(&zero).expect("latest"), Confirm::delay(0));
    for (name, value) in [
        ("CREABUZZ_KS_MAX_HEAD_AGE_SECS", "20"),
        ("CREABUZZ_KS_CHECK_RPC_URL", "https://second.example"),
        ("CREABUZZ_KS_MAX_HEAD_LAG_SECS", "30"),
    ] {
        let mut pairs = zero.to_vec();
        pairs.push((name, value));
        let err = parse(&pairs).expect_err(name);
        assert!(err.to_string().contains(name), "{err}");
    }
    // A head age limit of 0 is "off", which is what 0 delay already is.
    let mut pairs = zero.to_vec();
    pairs.push(("CREABUZZ_KS_MAX_HEAD_AGE_SECS", "0"));
    assert!(parse(&pairs).is_ok());
}

#[test]
fn the_log_line_never_shows_the_second_nodes_address() {
    let line = Confirm::Delay {
        secs: 30,
        refresh_ms: 500,
        max_head_age_secs: 0,
        check_rpc: Some("https://second.example/v2/SECRETKEY".into()),
        max_head_lag_secs: 30,
    }
    .describe();
    assert!(
        line.contains("30 s old") && line.contains("second node set"),
        "{line}"
    );
    assert!(
        !line.contains("SECRETKEY") && !line.contains("second.example"),
        "{line}"
    );
    assert_eq!(Confirm::Tag("safe".into()).describe(), "the safe block");
}

fn probe() -> EvmAddress {
    EvmAddress::from_bytes([0x22; 20])
}

#[tokio::test]
async fn start_up_reads_the_chosen_block_by_hash_and_stops_a_node_that_cannot() {
    let chain = FakeChain::nine_a_second(3000, START);
    let (_, clock) = manual_clock(chain.time_at(3000));
    let c = Confirmer::new(delay(30)).with_clock(clock.clone());
    let warnings = c.startup_check(&chain, &probe()).await.expect("fine");
    let calls = chain.calls.lock().expect("lock").clone();
    assert_eq!(calls.len(), 1);
    assert!(
        calls[0].starts_with("0x") && calls[0].len() == 66,
        "{calls:?}"
    );
    assert!(
        warnings
            .iter()
            .any(|w| w.contains("CREABUZZ_KS_CHECK_RPC_URL")),
        "no second node: say so. {warnings:?}"
    );
    // With a second node there is nothing to say.
    let second = Arc::new(FakeChain::nine_a_second(3000, START));
    let c = Confirmer::new(delay(30))
        .with_clock(clock.clone())
        .with_check_rpc(second);
    assert!(c
        .startup_check(&chain, &probe())
        .await
        .expect("fine")
        .is_empty());
    // A node that cannot answer a read on a block hash is a start-up error.
    chain.reject_hash_calls.store(true, Ordering::SeqCst);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    let err = c
        .startup_check(&chain, &probe())
        .await
        .expect_err("refused");
    assert!(err.contains(NO_HISTORY_WORDS), "{err}");
}

#[tokio::test]
async fn start_up_in_latest_mode_makes_no_reads() {
    let chain = FakeChain::nine_a_second(3000, START);
    for confirm in [delay(0), Confirm::Tag("latest".into())] {
        let c = Confirmer::new(confirm);
        assert!(c
            .startup_check(&chain, &probe())
            .await
            .expect("fine")
            .is_empty());
    }
    assert_eq!(chain.head_reads.load(Ordering::SeqCst), 0);
    assert!(chain.calls.lock().expect("lock").is_empty());
}

#[tokio::test]
async fn start_up_warns_when_the_tag_block_trails_the_newest_by_more_than_two_minutes() {
    let c = Confirmer::new(Confirm::Tag("safe".into()));
    // Nine blocks a second, safe 1,200 blocks (133 s) behind.
    let chain = FakeChain::nine_a_second(5000, START);
    chain.safe_lag.store(1200, Ordering::SeqCst);
    let warnings = c.startup_check(&chain, &probe()).await.expect("fine");
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    assert!(warnings[0].contains("133 s") && warnings[0].contains("CREABUZZ_KS_CONFIRM=delay"));
    // 1,080 blocks is exactly 120 s: no warning.
    chain.safe_lag.store(1080, Ordering::SeqCst);
    assert!(c
        .startup_check(&chain, &probe())
        .await
        .expect("fine")
        .is_empty());
    // A node that cannot read blocks gives a warning, never an error: tag mode never needed that.
    let chain = FakeChain::nine_a_second(5000, START);
    chain.fail_blocks.store(true, Ordering::SeqCst);
    let warnings = c.startup_check(&chain, &probe()).await.expect("not fatal");
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].contains("could not compare"), "{warnings:?}");
}

#[tokio::test]
async fn a_node_that_answers_another_block_than_asked_for_is_a_node_failure() {
    for off in [1u64, 1000] {
        let chain = FakeChain::nine_a_second(3000, START);
        chain.misnumber.store(off, Ordering::SeqCst);
        let (_, clock) = manual_clock(chain.time_at(3000));
        let c = Confirmer::new(delay(30)).with_clock(clock);
        let err = chosen_number(&c, &chain).await.expect_err("no answer");
        assert!(
            matches!(&err, KeyServerError::Upstream(m) if m.contains("different block")),
            "offset {off}: {err:?}"
        );
    }
}

#[tokio::test]
async fn the_cache_ages_on_the_monotonic_clock_when_the_wall_clock_steps_back() {
    let chain = FakeChain::nine_a_second(3000, START);
    let (wall, wall_clock) = manual_clock(chain.time_at(3000));
    let (mono, mono_clock) = manual_clock(0);
    let wall_start = wall.load(Ordering::SeqCst);
    let c = Confirmer::new(delay(30)).with_clocks(wall_clock, mono_clock);
    c.selector(&chain).await.expect("first");
    assert_eq!(chain.head_reads.load(Ordering::SeqCst), 1);
    // ten minutes of real time pass while the wall clock is stepped back ten minutes
    mono.store(600_000, Ordering::SeqCst);
    wall.store(wall_start - 600_000, Ordering::SeqCst);
    c.selector(&chain).await.expect("refreshed");
    assert_eq!(
        chain.head_reads.load(Ordering::SeqCst),
        2,
        "the answer is refreshed, not served from a cache that looks brand new"
    );
    // The wall clock is then corrected forward ten minutes while one second of real time passes and the node fails:
    // the answer is one second old, and is served, whatever the wall clock says.
    mono.store(601_000, Ordering::SeqCst);
    wall.store(wall_start, Ordering::SeqCst);
    chain.fail_blocks.store(true, Ordering::SeqCst);
    c.selector(&chain)
        .await
        .expect("an answer one second old is still served");
}

#[tokio::test]
async fn a_clock_that_goes_back_makes_the_cache_expired_not_fresh() {
    let chain = FakeChain::nine_a_second(3000, START);
    let (now, clock) = manual_clock(chain.time_at(3000));
    let base = now.load(Ordering::SeqCst);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    c.selector(&chain).await.expect("first");
    now.store(base - 600_000, Ordering::SeqCst);
    c.selector(&chain).await.expect("refreshed");
    assert_eq!(chain.head_reads.load(Ordering::SeqCst), 2);
    // and a failed refresh does not serve an answer whose age cannot be told
    now.store(base - 1_200_000, Ordering::SeqCst);
    chain.fail_blocks.store(true, Ordering::SeqCst);
    assert!(matches!(
        c.selector(&chain).await,
        Err(KeyServerError::Upstream(_))
    ));
}

#[tokio::test]
async fn a_clock_that_goes_back_after_a_failed_refresh_is_tried_again_at_once() {
    let chain = FakeChain::nine_a_second(3000, START);
    let (now, clock) = manual_clock(chain.time_at(3000));
    let base = now.load(Ordering::SeqCst);
    let c = Confirmer::new(delay(30)).with_clock(clock);
    c.selector(&chain).await.expect("first");
    // 50 s later the node fails; the last good answer is served and the failed try is stamped at 50 s
    chain.fail_blocks.store(true, Ordering::SeqCst);
    now.store(base + 50_000, Ordering::SeqCst);
    c.selector(&chain).await.expect("stale");
    // the clock steps back to 10 s after the answer was chosen, and the node is back
    chain.fail_blocks.store(false, Ordering::SeqCst);
    now.store(base + 10_000, Ordering::SeqCst);
    let reads = chain.head_reads.load(Ordering::SeqCst);
    c.selector(&chain).await.expect("refreshed");
    assert_eq!(
        chain.head_reads.load(Ordering::SeqCst),
        reads + 1,
        "the failed try stamped in the future does not hold the refresh back"
    );
}
