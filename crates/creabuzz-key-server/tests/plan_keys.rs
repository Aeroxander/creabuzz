//! Three real key servers, a real anvil node, the real pot and the `PlanAccess` adapter.
//!
//! Nothing in the access path is mocked: each server is the `creabuzz-key-server` binary in its own process with its
//! own master key and its own HTTP port; each reads `hasAccess(address,bytes)` from the chain with `eth_call` at the
//! `safe` block; backers join and take their money out through the real Launcher and Treasury
//! (`contracts/pot`); time moves with anvil's clock.
//!
//! The test needs Foundry (`anvil`, `forge`, `cast`), so it only runs on request:
//!
//! ```text
//! cd contracts/seal && forge build        # once
//! cargo test -p creabuzz-key-server --test plan_keys -- --ignored --nocapture
//! ```
//!
//! Tools are looked up in `$SEAL_TOOLS_DIR`, then `~/.foundry/bin`, then `PATH`.

mod common;

use std::time::Instant;

use buzz_evm_auth::EvmAddress;
use buzz_sealed::paywall_namespace;
use buzz_sealed::protocol::verify_service_info;
use buzz_sealed::Operator;
use common::*;

// ---------------------------------------------------------------- the story

#[tokio::test]
#[ignore = "needs Foundry (anvil, forge, cast) and a built contracts/seal; run with --ignored"]
async fn two_of_three_plan_keys_with_real_servers_and_a_real_chain() {
    let started = Instant::now();
    let people: Vec<Person> = [
        "founder A",
        "founder B",
        "alice",
        "bob",
        "carol",
        "dave",
        "erin",
    ]
    .iter()
    .zip(KEYS)
    .map(|(n, k)| Person::new(n, k))
    .collect();
    let [_founder_a, _founder_b, alice, bob, carol, dave, erin] = &people[..] else {
        unreachable!()
    };

    let chain = Chain::start();
    let d = deploy(&chain);
    eprintln!("chain up at {}, access contract {}", chain.rpc, d.access);

    // Three key servers: their own keys, their own ports, the same chain.
    let mut servers = [Server::new(), Server::new(), Server::new()];
    for s in &mut servers {
        s.start(&chain.rpc, &d.access);
    }
    let http = reqwest::Client::new();
    let mut ops = Vec::new();
    for s in &servers {
        let info: buzz_sealed::protocol::ServiceInfo = http
            .get(format!("{}/v1/service", s.url()))
            .send()
            .await
            .expect("service")
            .json()
            .await
            .expect("json");
        ops.push(Operator {
            id: info.service_id,
            public_key: verify_service_info(&info).expect("proof of possession"),
        });
    }
    let access_addr = EvmAddress::parse(&d.access).expect("access address");
    let ns = paywall_namespace(CHAIN_ID, access_addr.as_bytes());
    let all: Vec<&Server> = servers.iter().collect();

    // Alice backs plan A and bob backs plan B in period 0. Carol backs nothing.
    back(&chain, &d, alice, &d.treasury_a);
    back(&chain, &d, bob, &d.treasury_b);
    chain.pass_a_period();
    let period_now = chain.cast(&[
        "call",
        &d.access,
        "currentPeriod(bytes32)(uint32)",
        &hex32(&d.plan_a),
    ]);
    assert_eq!(period_now, "1", "the chain says plan A is in period 1");

    // A creator seals the period-1 key of plan A to the three servers, 2 needed.
    let t = Instant::now();
    let (key1, cid1, sealed1, header1) = seal_period(ns, &d.plan_a, 1, &ops);
    eprintln!(
        "sealed a 32-byte period key to 3 servers (2 needed) in {:?}; header {} bytes as base64",
        t.elapsed(),
        header1.len()
    );
    let ask1 = Ask {
        access: &d.access,
        content_id: cid1,
        header: &header1,
    };

    // 1. A backer recovers the key from any two servers.
    for pair in [[0, 1], [0, 2], [1, 2]] {
        let t = Instant::now();
        let got = recover(
            &http,
            &[&servers[pair[0]], &servers[pair[1]]],
            alice,
            &ask1,
            &sealed1,
        )
        .await
        .unwrap_or_else(|e| panic!("alice with servers {pair:?}: {e}"));
        assert_eq!(got, key1);
        eprintln!(
            "ok  alice (backs plan A) recovers period 1 from servers {pair:?} in {:?}",
            t.elapsed()
        );
    }

    // The pot keeps no history, so the adapter writes it down: bob (a stranger to plan A) checks alice in for period 1.
    // Nobody checks dave in, and carol holds nothing, so she cannot be checked in at all.
    chain.send(
        bob,
        &d.access,
        "checkIn(bytes32,address[])",
        &[&hex32(&d.plan_a), &format!("[{}]", alice.address.to_hex())],
    );
    assert_eq!(
        chain
            .cast(&[
                "call",
                &d.access,
                "checkedIn(bytes32,address,uint32)(bool)",
                &hex32(&d.plan_a),
                &alice.address.to_hex(),
                "1",
            ])
            .trim(),
        "true",
        "alice is written down for period 1"
    );
    eprintln!("ok  bob checked alice in for period 1; the chain says she was seen backing in it");

    // Numbers: one share from one server (signature check, one `eth_call` at the safe block, one share opened and
    // encrypted back), 25 times in a row on this machine.
    let mut times = Vec::new();
    for _ in 0..25 {
        let t = Instant::now();
        fetch_share(&http, &servers[0], alice, &ask1)
            .await
            .expect("share");
        times.push(t.elapsed());
    }
    times.sort();
    eprintln!(
        "num one share from one server, 25 runs: min {:?}, median {:?}, max {:?}",
        times[0],
        times[times.len() / 2],
        times[times.len() - 1]
    );

    // 2. Someone who backs nothing, a backer of another plan, and a period that has not started are all refused by every server.
    assert!(
        refused_by_all(&http, &all, carol, &ask1).await,
        "carol backs nothing"
    );
    eprintln!("ok  carol (backs nothing) is refused by all 3 servers");
    assert!(
        refused_by_all(&http, &all, bob, &ask1).await,
        "bob backs plan B"
    );
    eprintln!("ok  bob (backs plan B) is refused plan A by all 3 servers");
    let (_, cid_b1, sealed_b1, header_b1) = seal_period(ns, &d.plan_b, 1, &ops);
    let ask_b1 = Ask {
        access: &d.access,
        content_id: cid_b1,
        header: &header_b1,
    };
    assert!(
        refused_by_all(&http, &all, alice, &ask_b1).await,
        "alice does not back plan B"
    );
    assert!(recover(&http, &all, bob, &ask_b1, &sealed_b1).await.is_ok());
    eprintln!("ok  alice is refused plan B; bob gets plan B");
    let (key2, cid2, sealed2, header2) = seal_period(ns, &d.plan_a, 2, &ops);
    let ask2 = Ask {
        access: &d.access,
        content_id: cid2,
        header: &header2,
    };
    assert!(
        refused_by_all(&http, &all, alice, &ask2).await,
        "period 2 has not started"
    );
    eprintln!("ok  alice is refused period 2 before it starts");

    // 3. The servers read the `safe` block: a join is not visible until the chain has moved on.
    back(&chain, &d, dave, &d.treasury_a);
    assert!(
        refused_by_all(&http, &all, dave, &ask1).await,
        "dave's join is in the newest block, not yet in the safe one"
    );
    eprintln!("ok  dave joined a moment ago: refused while the join is newer than the safe block");
    chain.settle();
    assert_eq!(
        recover(&http, &all, dave, &ask1, &sealed1)
            .await
            .expect("dave"),
        key1
    );
    eprintln!("ok  dave recovers period 1 once the join is in the safe block");

    // 4. With one server down, the other two still work.
    servers[1].stop();
    let up = [&servers[0], &servers[2]];
    let t = Instant::now();
    assert_eq!(
        recover(&http, &up, alice, &ask1, &sealed1)
            .await
            .expect("two left"),
        key1
    );
    eprintln!(
        "ok  server 1 down: alice still recovers from servers 0 and 2 in {:?}",
        t.elapsed()
    );
    let three: Vec<&Server> = servers.iter().collect();
    assert_eq!(
        recover(&http, &three, alice, &ask1, &sealed1)
            .await
            .expect("2 of 3 answer"),
        key1
    );

    // 5. With two down it fails, and says why.
    servers[2].stop();
    let err = recover(
        &http,
        &[&servers[0], &servers[1], &servers[2]],
        alice,
        &ask1,
        &sealed1,
    )
    .await
    .expect_err("one server is not enough");
    let text = err.to_string();
    assert!(
        matches!(
            err,
            Recover::TooFew {
                answered: 1,
                needed: 2,
                of: 3,
                ..
            }
        ),
        "{text}"
    );
    assert!(
        text.contains("only 1 of 3 key servers gave a share, 2 are needed"),
        "{text}"
    );
    eprintln!("ok  servers 1 and 2 down: {text}");
    servers[1].start(&chain.rpc, &d.access);
    servers[2].start(&chain.rpc, &d.access);
    let all: Vec<&Server> = servers.iter().collect();
    assert_eq!(
        recover(&http, &all, alice, &ask1, &sealed1)
            .await
            .expect("back up"),
        key1
    );
    eprintln!("ok  both servers restarted with the same keys: recovery works again");

    // 6. Period 2: alice takes her money out, erin backs the plan. Each period needs its own access.
    chain.pass_a_period();
    let alice_shares = chain.cast(&[
        "call",
        &d.shares_a,
        "balanceOf(address)(uint256)",
        &alice.address.to_hex(),
    ]);
    let alice_shares = alice_shares
        .split_whitespace()
        .next()
        .expect("balance")
        .to_string();
    chain.send(
        alice,
        &d.treasury_a,
        "leave(uint256,uint256,address)",
        &[&alice_shares, "0", &alice.address.to_hex()],
    );
    back(&chain, &d, erin, &d.treasury_a);
    chain.settle();
    assert_eq!(
        recover(&http, &all, erin, &ask2, &sealed2)
            .await
            .expect("erin period 2"),
        key2
    );
    eprintln!("ok  erin (joined in period 2) recovers period 2");
    assert!(
        refused_by_all(&http, &all, erin, &ask1).await,
        "erin did not back period 1"
    );
    eprintln!("ok  erin is refused period 1");
    assert!(
        refused_by_all(&http, &all, alice, &ask2).await,
        "alice took her money out"
    );
    assert_eq!(
        recover(&http, &all, alice, &ask1, &sealed1)
            .await
            .expect("alice keeps period 1"),
        key1
    );
    eprintln!(
        "ok  alice (took her money out in period 2) is refused period 2 and keeps period 1, the one she was seen backing in"
    );
    assert_eq!(
        recover(&http, &all, dave, &ask2, &sealed2)
            .await
            .expect("dave period 2"),
        key2
    );
    assert!(
        refused_by_all(&http, &all, dave, &ask1).await,
        "period 1 is over; the default opens the current period only"
    );
    eprintln!(
        "ok  dave (still backs) gets period 2 and, with no earlier periods open, not period 1"
    );

    // 7. A header of one period sent with the content id of another: the server refuses, whoever signs.
    let swapped = Ask {
        access: &d.access,
        content_id: cid2,
        header: &header1,
    };
    for s in &all {
        match fetch_share(&http, s, erin, &swapped).await {
            Err(Refusal::Said { status: 400, .. }) => {}
            other => panic!("erin asked period 2's access with period 1's header; got {other:?}"),
        }
    }
    eprintln!("ok  erin cannot use access to period 2 to open a period 1 header (400 from all 3)");

    // 8. Nobody checked erin in, so once she takes her money out the period she backed in closes behind her.
    let erin_shares = chain.cast(&[
        "call",
        &d.shares_a,
        "balanceOf(address)(uint256)",
        &erin.address.to_hex(),
    ]);
    let erin_shares = erin_shares
        .split_whitespace()
        .next()
        .expect("balance")
        .to_string();
    chain.send(
        erin,
        &d.treasury_a,
        "leave(uint256,uint256,address)",
        &[&erin_shares, "0", &erin.address.to_hex()],
    );
    chain.settle();
    assert!(
        refused_by_all(&http, &all, erin, &ask2).await,
        "erin was never written down for period 2 and holds nothing now"
    );
    eprintln!("ok  erin (never checked in) is refused period 2 after she takes her money out");
    // Alice stays open to the end: the record is not a count of anything and is never removed.
    assert_eq!(
        recover(&http, &all, alice, &ask1, &sealed1)
            .await
            .expect("alice still keeps period 1"),
        key1
    );

    eprintln!("whole story: {:?}", started.elapsed());
}
