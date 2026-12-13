//! Three real key servers, a real anvil node, the real pot, `PlanAccess` and `AccessSales` (items, passes, subscriptions).
//!
//! The same servers, the same binary and the same two-line configuration as for plan periods
//! (`CREABUZZ_KS_PAYWALLS=<PlanAccess>,<AccessSales>`); the only thing that changes is which contract a request names.
//! Each server asks `hasAccess(address,bytes)` on the contract the request names, at the `safe` block, with nothing
//! cached (a subscription ends). Everything the contract can say is exercised through the servers, from a client that
//! signs requests and recovers the sealed key from any two of the three:
//!
//! * `items_are_opened_by_buying_being_given_being_free_and_backing`: bought, stranger, gift (the recipient and nobody
//!   else), free, the backers-free flag and the plan's period switch, a plan period and an item side by side on one
//!   server, the old contract's address still serving old ids, an unknown contract refused, a server without the new
//!   address refusing items while the others serve them.
//! * `passes_reach_by_time_to_the_second`: the three scopes, a post made in the same second as the buy and one a second
//!   later, a period that starts in the second of the buy and one that starts a second after.
//! * `subscriptions_open_while_paid_and_close_when_they_lapse`: active, cancelled but paid, renewed, lapsed at the second,
//!   a gift of months, signing up again.
//! * `a_purchase_opens_a_set_number_of_seconds_after_its_block_by_the_clock_not_by_the_safe_block`: the servers confirm by
//!   time (`CREABUZZ_KS_CONFIRM=delay`) on the real clock, with no time travel: refused while the purchase is younger than the
//!   delay, opened once it is older, and on a chain that has gone quiet opened after the delay with no newer block.
//! * `item_ids_match_the_shared_vectors`: no chain; the content id bytes of the shared fixture.
//!
//! The chain tests need Foundry (`anvil`, `forge`, `cast`), so they only run on request:
//!
//! ```text
//! cd contracts/seal && forge build        # once
//! cargo test -p creabuzz-key-server --test sales_keys -- --ignored --nocapture --test-threads=1
//! ```
//!
//! Tools are looked up in `$SEAL_TOOLS_DIR`, then `~/.foundry/bin`, then `PATH`. Each test starts its own chain, so time
//! travel in one never moves another.

mod common;

use buzz_evm_auth::EvmAddress;
use buzz_sealed::protocol::verify_service_info;
use buzz_sealed::{
    paywall_namespace, plan_content_id, ObjectID, Operator, SealedContent, CONTENT_ID_LENGTH,
};
use common::*;
use serde_json::Value;

const DAY: u64 = 86_400;
/// 5.00 play dollars, the price of a post.
const POST: u64 = 5_000_000;
/// 10.00 play dollars, the price of a month.
const MONTH: u64 = 10_000_000;
/// The most the platform part may take, as the buyer's sheet would sign it (the launch split is 5%).
const CUT_BPS: &str = "500";
/// `FLAG_FREE`, `FLAG_BACKERS_FREE`: the item's flags as the contract defines them.
const FREE: u8 = 1;
const BACKERS_FREE: u8 = 2;
/// The pass scopes, in the contract's order.
const SO_FAR: u8 = 0;
const SO_FAR_PLUS_YEAR: u8 = 1;
const FOREVER: u8 = 2;

// ---------------------------------------------------------------- the world

/// What a creator seals: the key, the content id it is bound to, and the header that travels with it.
struct Sealed {
    key: [u8; 32],
    cid: [u8; CONTENT_ID_LENGTH],
    sealed: SealedContent,
    header: String,
}

fn sealed(ns: ObjectID, cid: [u8; CONTENT_ID_LENGTH], ops: &[Operator]) -> Sealed {
    let (key, cid, sealed, header) = seal_id(ns, cid, ops);
    Sealed {
        key,
        cid,
        sealed,
        header,
    }
}

struct Story {
    chain: Chain,
    d: Deployed,
    http: reqwest::Client,
    servers: Vec<Server>,
    ops: Vec<Operator>,
    /// The seal namespace of `AccessSales`, and of `PlanAccess`.
    ns_sales: ObjectID,
    ns_plan: ObjectID,
    /// Founder A: runs plan A, so sells on it, and owns the sales contract.
    seller: Person,
    /// Item `n` of plan A, sealed for the sales contract, by number.
    items: Vec<Sealed>,
    /// When plan A launched: period 0 starts then.
    launched: u64,
}

impl Story {
    /// A chain with the pot, both access contracts and plan A; three key servers that serve both contracts.
    async fn start() -> Self {
        Self::start_confirming(&[("CREABUZZ_KS_BLOCK_TAG", "safe")]).await
    }

    /// Like [`Story::start`], with the servers told how to confirm (`CREABUZZ_KS_CONFIRM` and companions, or a tag).
    async fn start_confirming(confirm: &[(&str, &str)]) -> Self {
        let chain = Chain::start();
        let d = deploy(&chain);
        let both = format!("{},{}", d.access, d.sales);
        let mut servers: Vec<Server> = (0..3).map(|_| Server::new()).collect();
        for s in &mut servers {
            s.start_with(&chain.rpc, &both, confirm);
        }
        // No kept connections: a test restarts servers, and a connection to the old process would fail the next request.
        let http = reqwest::Client::builder()
            .pool_max_idle_per_host(0)
            .build()
            .expect("client");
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
        let namespace = |addr: &str| {
            let a = EvmAddress::parse(addr).expect("address");
            paywall_namespace(CHAIN_ID, a.as_bytes())
        };
        let launched = launched_at(&chain, &d, &d.plan_a);
        eprintln!(
            "chain up at {}; PlanAccess {}, AccessSales {}; plan A launched at {launched}",
            chain.rpc, d.access, d.sales
        );
        Self {
            ns_sales: namespace(&d.sales),
            ns_plan: namespace(&d.access),
            seller: Person::new("creator", KEYS[0]),
            items: Vec::new(),
            chain,
            d,
            http,
            servers,
            ops,
            launched,
        }
    }

    fn item(&self, number: u32) -> &Sealed {
        &self.items[number as usize]
    }

    fn plan(&self) -> String {
        hex32(&self.d.plan_a)
    }

    /// A person with gas money, play dollars and an approval for the sales contract (as the buy sheet leaves them).
    fn guest(&self, name: &str, approve: u64) -> Person {
        let p = Person::fresh(name);
        self.chain.fund(&p);
        self.chain.send(&p, &self.d.usd, "faucet()", &[]);
        self.chain.send(
            &p,
            &self.d.usd,
            "approve(address,uint256)",
            &[&self.d.sales, &approve.to_string()],
        );
        p
    }

    fn sell(&self, who: &Person, sig: &str, args: &[&str]) {
        self.chain.send(who, &self.d.sales, sig, args);
    }

    /// The creator seals an item key for the number the contract will give it, then publishes it (at a set time, if given).
    fn publish(&mut self, price: u64, flags: u8, at: Option<u64>) -> u32 {
        let number = u32::try_from(self.items.len()).expect("number");
        let item = sealed(
            self.ns_sales,
            item_content_id(&self.d.plan_a, number),
            &self.ops,
        );
        self.items.push(item);
        let (n, p, f) = (number.to_string(), price.to_string(), flags.to_string());
        // The contract needs a lock and a list word to publish; these tests read keys, not the lock file, so any non-zero words do.
        let (lock, list) = (
            format!("0x{:064x}", u64::from(number) + 1),
            format!("0x{:064x}", u64::from(number) + 0x1000),
        );
        let args = [self.plan(), n, p, f, lock, list];
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        let sig = "publishItem(bytes32,uint32,uint64,uint8,bytes32,bytes32)";
        match at {
            Some(t) => self
                .chain
                .send_at(t, &self.seller, &self.d.sales, sig, &args),
            None => self.sell(&self.seller, sig, &args),
        }
        number
    }

    fn buy_item(&self, payer: &Person, number: u32, to: &Person) {
        self.sell(
            payer,
            "buyItem(bytes32,uint32,address,uint256,uint16)",
            &[
                &self.plan(),
                &number.to_string(),
                &to.address.to_hex(),
                &POST.to_string(),
                CUT_BPS,
            ],
        );
    }

    fn buy_pass(&self, at: Option<u64>, payer: &Person, scope: u8, price: u64) {
        let to = payer.address.to_hex();
        let plan = self.plan();
        let (scope, price) = (scope.to_string(), price.to_string());
        let args = [plan.as_str(), &scope, &to, &price, CUT_BPS];
        let sig = "buyPass(bytes32,uint8,address,uint256,uint16)";
        match at {
            Some(t) => self.chain.send_at(t, payer, &self.d.sales, sig, &args),
            None => self.sell(payer, sig, &args),
        }
    }

    fn paid_until(&self, who: &Person) -> u64 {
        let out = self.chain.call(
            &self.d.sales,
            "subscriptionOf(bytes32,address)(uint64,uint64,bool)",
            &[&self.plan(), &who.address.to_hex()],
        );
        first_number(&out)
    }

    /// A period of plan A, sealed for the named contract.
    fn period(&self, ns: ObjectID, period: u32) -> Sealed {
        sealed(ns, plan_content_id(&self.d.plan_a, period), &self.ops)
    }

    // ------------------------------------------------------------ what a client sees

    fn ask<'a>(&self, contract: &'a str, s: &'a Sealed) -> Ask<'a> {
        Ask {
            access: contract,
            content_id: s.cid,
            header: &s.header,
        }
    }

    /// `Ok(state)` when every server refuses with a 403 (`no_access` or `confirming`) naming the content id; the
    /// first server's answer otherwise.
    async fn denial(&self, who: &Person, contract: &str, s: &Sealed) -> Result<String, String> {
        let mut states = Vec::new();
        for server in &self.servers {
            match fetch_share(&self.http, server, who, &self.ask(contract, s)).await {
                Err(Refusal::Said { status: 403, body }) if body.contains(&hex::encode(s.cid)) => {
                    let v: Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
                    states.push(v["state"].as_str().unwrap_or("").to_string());
                }
                other => return Err(format!("{} from {}: {other:?}", who.name, server.url())),
            }
        }
        if states.windows(2).any(|w| w[0] != w[1]) {
            return Err(format!("the servers disagree: {states:?}"));
        }
        Ok(states.remove(0))
    }

    /// What the chain itself says at the block the servers read (`why`: 0 no, 1 free, 2 bought, 3 pass, 4 subscription,
    /// 5 backing, 6 the plan's team).
    fn why(&self, who: &Person, s: &Sealed) -> u8 {
        let out = self.chain.cast(&[
            "call",
            &self.d.sales,
            "why(address,bytes)(uint8)",
            &who.address.to_hex(),
            &format!("0x{}", hex::encode(s.cid)),
            "--block",
            "safe",
        ]);
        first_number(&out).try_into().expect("a reason code")
    }

    /// Every server gives its share and the shares open the sealed key; `reason` is what the contract says it is for.
    async fn opens(&self, who: &Person, contract: &str, s: &Sealed, what: &str) {
        let all: Vec<&Server> = self.servers.iter().collect();
        match recover(&self.http, &all, who, &self.ask(contract, s), &s.sealed).await {
            Ok(key) => assert_eq!(key, s.key, "{what}: the wrong key came out"),
            Err(e) => panic!("{what}: {} should open it, but: {e}", who.name),
        }
        eprintln!("ok  {what}");
    }

    /// The sales contract's own answer for the same question is the reason the servers released the key.
    async fn opens_sales(&self, who: &Person, s: &Sealed, reason: u8, what: &str) {
        self.opens(who, &self.d.sales, s, what).await;
        assert_eq!(self.why(who, s), reason, "{what}: the contract's reason");
    }

    async fn refused(&self, who: &Person, contract: &str, s: &Sealed, what: &str) {
        match self.denial(who, contract, s).await {
            Ok(state) => assert_eq!(state, "no_access", "{what}"),
            Err(e) => panic!(
                "{what}: {} should be refused by all 3 servers: {e}",
                who.name
            ),
        }
        eprintln!("ok  {what}");
    }

    async fn refused_sales(&self, who: &Person, s: &Sealed, what: &str) {
        self.refused(who, &self.d.sales, s, what).await;
        assert_eq!(self.why(who, s), 0, "{what}: the contract's reason");
    }

    /// Every server refuses a request with a 400 whose words contain `words`.
    async fn bad_request(&self, who: &Person, ask: &Ask<'_>, words: &str, what: &str) {
        for server in &self.servers {
            match fetch_share(&self.http, server, who, ask).await {
                Err(Refusal::Said { status: 400, body }) if body.contains(words) => {}
                other => panic!(
                    "{what}: expected a 400 with {words:?} from {}, got {other:?}",
                    server.url()
                ),
            }
        }
        eprintln!("ok  {what}");
    }
}

/// The first number in a `cast` answer (`1700000000 [1.7e9]` and `7` both read right).
fn first_number(out: &str) -> u64 {
    out.split_whitespace()
        .next()
        .and_then(|w| w.parse().ok())
        .unwrap_or_else(|| panic!("no number in {out:?}"))
}

// ---------------------------------------------------------------- confirming by time

/// Seconds the servers of the delay test wait; the test's steps are written for this number.
const DELAY_SECS: u64 = 5;

/// Waits until the wall clock has reached `time` (whole seconds).
async fn wait_until(time: u64) {
    while now_secs() < time {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}

#[tokio::test]
#[ignore = "needs Foundry (anvil, forge, cast) and a built contracts/seal; run with --ignored"]
async fn a_purchase_opens_a_set_number_of_seconds_after_its_block_by_the_clock_not_by_the_safe_block(
) {
    let delay = DELAY_SECS.to_string();
    let mut s = Story::start_confirming(&[
        ("CREABUZZ_KS_CONFIRM", "delay"),
        ("CREABUZZ_KS_CONFIRM_DELAY_SECS", &delay),
        ("CREABUZZ_KS_HEAD_REFRESH_MS", "50"),
    ])
    .await;
    let sales = s.d.sales.clone();
    let bob = s.guest("bob", 500_000_000);
    let cora = s.guest("cora", 500_000_000);
    let first = s.publish(POST, 0, None);
    let second = s.publish(POST, 0, None);
    let (i_first, i_second) = (&s.items[first as usize], &s.items[second as usize]);

    // bob buys. Anvil stamps the block with the real clock, and nothing here moves time.
    s.buy_item(&bob, first, &bob);
    let bought = s.chain.now();
    // Two more blocks at once: the newest block is no older than the purchase, and `safe` would already hold it.
    s.chain.settle();
    let state = s.denial(&bob, &sales, i_first).await.expect("a refusal");
    assert_eq!(
        state, "confirming",
        "the purchase is younger than {DELAY_SECS} s"
    );
    eprintln!("ok  two blocks later, the purchase is still younger than the delay: confirming");

    // Two seconds on, a block is made: the newest block that is five seconds old is still before the purchase.
    wait_until(bought + 2).await;
    s.chain.cast(&["rpc", "evm_mine"]);
    let state = s.denial(&bob, &sales, i_first).await.expect("a refusal");
    assert_eq!(state, "confirming", "two seconds is not {DELAY_SECS}");
    assert!(
        now_secs() < bought + DELAY_SECS,
        "this machine was too slow for the test's timings: the delay passed before the check"
    );
    eprintln!("ok  two seconds after the purchase: still confirming");

    // Six seconds after the purchase block, a block is made: a block five seconds old now holds the purchase.
    wait_until(bought + DELAY_SECS + 1).await;
    s.chain.cast(&["rpc", "evm_mine"]);
    s.opens(
        &bob,
        &sales,
        i_first,
        "bob opens the post five seconds after buying it",
    )
    .await;
    s.refused_sales(
        &cora,
        i_first,
        "cora, who has not bought yet, is refused it",
    )
    .await;

    // A quiet chain: cora buys the other post and nobody makes another block. After the delay the head itself is old
    // enough, so the purchase opens with no unrelated transaction (the servers ask the node whether it is syncing).
    s.buy_item(&cora, second, &cora);
    let bought = s.chain.now();
    let state = s.denial(&cora, &sales, i_second).await.expect("a refusal");
    assert_eq!(state, "confirming", "cora paid a moment ago");
    wait_until(bought + DELAY_SECS + 1).await;
    s.opens(
        &cora,
        &sales,
        i_second,
        "cora opens her post five seconds after buying it, with no newer block",
    )
    .await;
}

// ---------------------------------------------------------------- items

#[tokio::test]
#[ignore = "needs Foundry (anvil, forge, cast) and a built contracts/seal; run with --ignored"]
async fn items_are_opened_by_buying_being_given_being_free_and_backing() {
    let mut s = Story::start().await;
    let sales = s.d.sales.clone();
    let old = s.d.access.clone();

    // The people: alice backs plan A; bob buys; carol is a stranger; erin pays for dave's gift.
    let alice = Person::fresh("alice");
    s.chain.fund(&alice);
    back(&s.chain, &s.d, &alice, &s.d.treasury_a);
    let bob = s.guest("bob", 500_000_000);
    let carol = s.guest("carol", 500_000_000);
    let dave = s.guest("dave", 500_000_000);
    let erin = s.guest("erin", 500_000_000);
    let seller = s.seller.clone();

    // Four posts: one for sale, one for sale that backers get free, a free one, one to give away as a gift.
    let for_sale = s.publish(POST, 0, None);
    let backers = s.publish(POST, BACKERS_FREE, None);
    let free = s.publish(0, FREE, None);
    let gift = s.publish(POST, 0, None);
    let unpublished = sealed(s.ns_sales, item_content_id(&s.d.plan_a, 9), &s.ops);
    s.chain.settle();
    // The chain, the Rust id builder and the shared vectors agree on the bytes of an item id.
    assert_eq!(
        s.chain
            .call(&sales, "itemId(bytes32,uint32)(bytes)", &[&s.plan(), "3"])
            .trim_start_matches("0x"),
        hex::encode(item_content_id(&s.d.plan_a, 3)),
        "the contract builds the same id"
    );

    // 1. A stranger gets only what is free.
    let (i_sale, i_back, i_free, i_gift) = (
        &s.items[for_sale as usize],
        &s.items[backers as usize],
        &s.items[free as usize],
        &s.items[gift as usize],
    );
    s.refused_sales(
        &carol,
        i_sale,
        "carol (a stranger) is refused a post for sale",
    )
    .await;
    s.refused_sales(&carol, i_back, "carol is refused the backers' post")
        .await;
    s.refused_sales(&carol, i_gift, "carol is refused the other post for sale")
        .await;
    s.opens_sales(&carol, i_free, 1, "carol opens the free post")
        .await;

    // 2. Buying opens that one post for the buyer, and only once the servers' block has the sale.
    s.refused_sales(&bob, i_sale, "bob has not bought yet: refused")
        .await;
    s.buy_item(&bob, for_sale, &bob);
    let state = s.denial(&bob, &sales, i_sale).await.expect("a refusal");
    assert_eq!(
        state, "confirming",
        "bob paid a moment ago, the safe block has not caught up"
    );
    eprintln!(
        "ok  bob bought a moment ago: told it is not confirmed yet, not that he has no access"
    );
    s.chain.settle();
    s.opens_sales(&bob, i_sale, 2, "bob opens the post he bought")
        .await;
    s.refused_sales(&bob, i_gift, "bob is refused the other post for sale")
        .await;
    s.refused_sales(&bob, i_back, "bob is refused the backers' post")
        .await;
    s.refused_sales(&carol, i_sale, "carol is still refused bob's post")
        .await;

    // 3. Backers and customers are separate: the flag gives a backer the flagged post, not the others.
    s.opens_sales(
        &alice,
        i_back,
        5,
        "alice (backs the plan) opens the post flagged for backers",
    )
    .await;
    s.refused_sales(
        &alice,
        i_sale,
        "alice is refused a post for sale that is not flagged",
    )
    .await;
    s.opens_sales(&alice, i_free, 1, "alice opens the free post")
        .await;

    // 4. A gift opens the post for the person it is for and for nobody else, not even the one who paid.
    s.buy_item(&erin, gift, &dave);
    s.chain.settle();
    s.opens_sales(&dave, i_gift, 2, "dave opens the post erin gave him")
        .await;
    s.refused_sales(&erin, i_gift, "erin, who paid for the gift, is refused it")
        .await;
    s.refused_sales(&carol, i_gift, "carol is refused the gifted post")
        .await;
    s.refused_sales(&bob, i_gift, "bob is refused the gifted post")
        .await;
    s.refused_sales(&dave, i_sale, "dave got one post, not bob's")
        .await;

    // 5. The plan's own seller opens everything of their own, and a post that was never published opens for nobody.
    s.opens_sales(&seller, i_sale, 6, "the creator opens their own post")
        .await;
    s.refused_sales(
        &seller,
        &unpublished,
        "nobody, the creator included, opens a post that was never published",
    )
    .await;
    s.refused_sales(
        &bob,
        &unpublished,
        "an unpublished post is refused to a buyer too",
    )
    .await;

    // 6. A plan period and an item of the same plan, on the same servers, side by side.
    let period_sales = s.period(s.ns_sales, 0);
    let period_old = s.period(s.ns_plan, 0);
    assert_eq!(
        s.chain
            .call(&old, "currentPeriod(bytes32)(uint32)", &[&s.plan()])
            .trim(),
        "0"
    );
    s.opens_sales(
        &alice,
        &period_sales,
        5,
        "alice opens period 0 through the sales contract (backers keep their periods)",
    )
    .await;
    s.refused_sales(
        &bob,
        &period_sales,
        "bob, who bought a post, is refused period 0",
    )
    .await;
    s.refused_sales(&carol, &period_sales, "carol is refused period 0")
        .await;
    s.opens_sales(
        &seller,
        &period_sales,
        6,
        "the creator opens period 0 of their own plan",
    )
    .await;
    s.opens(
        &alice,
        &old,
        &period_old,
        "alice opens period 0 through the old paywall address, as before",
    )
    .await;
    s.refused(
        &bob,
        &old,
        &period_old,
        "bob is refused period 0 by the old paywall",
    )
    .await;
    s.refused(
        &carol,
        &old,
        &period_old,
        "carol is refused period 0 by the old paywall",
    )
    .await;
    s.refused(
        &seller,
        &old,
        &period_old,
        "the old paywall never had a row for the creator (only the sales contract has)",
    )
    .await;
    // The old contract cannot be made to open an item: its answer for an item id is no, for a backer and a buyer alike.
    let item_under_old = sealed(s.ns_plan, item_content_id(&s.d.plan_a, for_sale), &s.ops);
    s.refused(
        &alice,
        &old,
        &item_under_old,
        "the old paywall refuses an item id to a backer",
    )
    .await;
    s.refused(
        &bob,
        &old,
        &item_under_old,
        "the old paywall refuses an item id to its buyer",
    )
    .await;
    s.opens(
        &bob,
        &sales,
        i_sale,
        "the same item id, asked of the sales contract, opens for bob",
    )
    .await;

    // 7. The plan's "backers get periods free" switch is the creator's, and it is about periods only.
    s.sell(
        &seller,
        "setPeriodBackersFree(bytes32,bool)",
        &[&s.plan(), "false"],
    );
    s.chain.settle();
    s.refused_sales(
        &alice,
        &period_sales,
        "switch off: backing opens no period through the sales contract",
    )
    .await;
    s.opens(
        &alice,
        &old,
        &period_old,
        "switch off: the old paywall still opens period 0 for alice (it never read the switch)",
    )
    .await;
    s.opens_sales(
        &alice,
        i_back,
        5,
        "switch off: the post flagged for backers still opens (its own flag)",
    )
    .await;
    // The flag on one post: off, the backer is refused; on again, the backer is back in.
    s.sell(
        &seller,
        "setItem(bytes32,uint32,uint64,uint8)",
        &[&s.plan(), &backers.to_string(), &POST.to_string(), "0"],
    );
    s.chain.settle();
    s.refused_sales(
        &alice,
        i_back,
        "flag off: alice is refused the post, it is for sale like the others",
    )
    .await;
    s.sell(
        &seller,
        "setItem(bytes32,uint32,uint64,uint8)",
        &[&s.plan(), &backers.to_string(), &POST.to_string(), "2"],
    );
    s.sell(
        &seller,
        "setPeriodBackersFree(bytes32,bool)",
        &[&s.plan(), "true"],
    );
    s.chain.settle();
    s.opens_sales(&alice, i_back, 5, "flag on again: alice opens the post")
        .await;
    s.opens_sales(
        &alice,
        &period_sales,
        5,
        "switch on again: alice opens period 0 through the sales contract",
    )
    .await;

    // 8. A contract the servers do not serve is refused, whether the request or the header names it.
    let stranger_contract = s.d.usd.clone(); // a real contract with the right shape of address, in nobody's list
    let ns_other = paywall_namespace(
        CHAIN_ID,
        EvmAddress::parse(&stranger_contract)
            .expect("address")
            .as_bytes(),
    );
    let under_other = sealed(ns_other, i_sale.cid, &s.ops);
    s.bad_request(
        &bob,
        &Ask {
            access: &stranger_contract,
            content_id: under_other.cid,
            header: &under_other.header,
        },
        "paywall not served",
        "a request naming a contract the servers do not serve is refused",
    )
    .await;
    s.bad_request(
        &bob,
        &Ask {
            access: &sales,
            content_id: under_other.cid,
            header: &under_other.header,
        },
        "header is not for this plan, period or server",
        "a header sealed for another contract does not open through the sales contract",
    )
    .await;
    s.bad_request(
        &bob,
        &Ask {
            access: &old,
            content_id: i_sale.cid,
            header: &i_sale.header,
        },
        "header is not for this plan, period or server",
        "an item header (sealed for the sales contract) does not open through the old paywall address",
    )
    .await;
    s.bad_request(
        &alice,
        &Ask {
            access: &sales,
            content_id: period_old.cid,
            header: &period_old.header,
        },
        "header is not for this plan, period or server",
        "a period header sealed for the old paywall does not open through the sales contract",
    )
    .await;

    // 9. A server whose list lacks the sales contract refuses items; the others still serve them, so two of three
    // is enough, and one of three is not. Periods of the old paywall are served by all three throughout.
    let old_only = old.clone();
    let both = format!("{},{}", s.d.access, s.d.sales);
    let rpc = s.chain.rpc.clone();
    s.servers[2].stop();
    s.servers[2].start(&rpc, &old_only);
    match fetch_share(&s.http, &s.servers[2], &bob, &s.ask(&sales, i_sale)).await {
        Err(Refusal::Said { status: 400, body }) if body.contains("paywall not served") => {}
        other => panic!("a server without the sales contract in its list: {other:?}"),
    }
    s.opens(
        &bob,
        &sales,
        i_sale,
        "server 2 serves only the old paywall: bob still opens his post from servers 0 and 1",
    )
    .await;
    s.servers[1].stop();
    s.servers[1].start(&rpc, &old_only);
    let all: Vec<&Server> = s.servers.iter().collect();
    match recover(&s.http, &all, &bob, &s.ask(&sales, i_sale), &i_sale.sealed).await {
        Err(Recover::TooFew {
            answered: 1,
            needed: 2,
            of: 3,
            why,
        }) => {
            assert!(
                why.iter()
                    .filter(|w| w.contains("paywall not served"))
                    .count()
                    == 2,
                "{why:?}"
            );
        }
        other => panic!("one server with the sales contract is not enough: {other:?}"),
    }
    eprintln!("ok  servers 1 and 2 without the sales contract: bob's post does not open (1 of 3), and the words say why");
    s.opens(
        &alice,
        &old,
        &period_old,
        "the same two servers still serve the old paywall's period",
    )
    .await;
    for i in [1, 2] {
        s.servers[i].stop();
        s.servers[i].start(&rpc, &both);
    }
    s.opens(
        &bob,
        &sales,
        i_sale,
        "all three serve both again: bob opens his post",
    )
    .await;
}

// ---------------------------------------------------------------- passes

#[tokio::test]
#[ignore = "needs Foundry (anvil, forge, cast) and a built contracts/seal; run with --ignored"]
async fn passes_reach_by_time_to_the_second() {
    let mut s = Story::start().await;
    let sales = s.d.sales.clone();
    let seller = s.seller.clone();
    let plan = s.plan();
    s.sell(
        &seller,
        "setPassPrices(bytes32,uint64,uint64,uint64)",
        &[&plan, "20000000", "30000000", "50000000"],
    );
    // Everybody is set up before the clock moves.
    let frank = s.guest("frank (so far)", 500_000_000);
    let ivan = s.guest(
        "ivan (so far, a second too early for period 1)",
        500_000_000,
    );
    let gil = s.guest("gil (so far, the very second period 1 starts)", 500_000_000);
    let grace = s.guest("grace (so far plus 12 months)", 500_000_000);
    let heidi = s.guest("heidi (forever)", 500_000_000);
    let carol = s.guest("carol (no pass)", 500_000_000);
    let launched = s.launched;
    let start = |p: u64| launched + p * PERIOD_SECS;

    // Two posts, then frank buys "so far" ten seconds after the second one (so both are strictly earlier).
    let i0 = s.publish(POST, 0, None);
    let i1 = s.publish(POST, 0, None);
    let bought = s.chain.now() + 10;
    s.buy_pass(Some(bought), &frank, SO_FAR, 20_000_000);
    // One post in the very second of the buy (it is included) and one a second later (it is not).
    let i2 = s.publish(POST, 0, Some(bought));
    let i3 = s.publish(POST, 0, Some(bought + 1));
    assert!(
        bought + 1 < start(1),
        "the early part of the story fits inside period 0"
    );
    s.buy_pass(None, &heidi, FOREVER, 50_000_000);
    s.chain.settle();
    s.opens_sales(
        &frank,
        s.item(i0),
        3,
        "frank (so far) opens a post made before he bought",
    )
    .await;
    s.opens_sales(&frank, s.item(i1), 3, "frank opens the second one")
        .await;
    s.opens_sales(
        &frank,
        s.item(i2),
        3,
        "frank opens a post made in the very second he bought",
    )
    .await;
    s.refused_sales(
        &frank,
        s.item(i3),
        "frank is refused a post made one second after he bought",
    )
    .await;
    s.opens_sales(&heidi, s.item(i3), 3, "heidi (forever) opens it")
        .await;
    for n in [i0, i1, i2, i3] {
        s.refused_sales(
            &carol,
            s.item(n),
            "carol, with no pass, is refused every post",
        )
        .await;
    }
    let p0 = s.period(s.ns_sales, 0);
    s.opens_sales(
        &frank,
        &p0,
        3,
        "frank opens period 0, which started before he bought",
    )
    .await;
    s.refused_sales(&carol, &p0, "carol is refused period 0")
        .await;

    // "So far" and a period boundary: ivan buys one second before period 1 starts, gil in the very second it starts.
    s.buy_pass(Some(start(1) - 1), &ivan, SO_FAR, 20_000_000);
    s.buy_pass(Some(start(1)), &gil, SO_FAR, 20_000_000);
    s.chain.settle_at(start(1));
    let p1 = s.period(s.ns_sales, 1);
    let p2 = s.period(s.ns_sales, 2);
    s.opens_sales(
        &gil,
        &p1,
        3,
        "gil, who bought in the second period 1 started, opens period 1",
    )
    .await;
    s.refused_sales(
        &ivan,
        &p1,
        "ivan, who bought one second earlier, is refused period 1",
    )
    .await;
    s.refused_sales(
        &frank,
        &p1,
        "frank is refused period 1 (he bought long before it started)",
    )
    .await;
    s.opens_sales(&heidi, &p1, 3, "heidi (forever) opens period 1")
        .await;
    s.opens_sales(&ivan, &p0, 3, "ivan opens period 0").await;
    s.opens_sales(&gil, &p0, 3, "gil opens period 0").await;
    s.refused_sales(
        &heidi,
        &p2,
        "period 2 has not started: closed to everyone, a forever pass included",
    )
    .await;
    s.refused_sales(&gil, &p2, "period 2 has not started: gil is refused")
        .await;

    // "So far plus 12 months": grace buys in the very second period 2 starts; her window ends 365 days later, to the
    // second, which is also the second period 367 starts (a period is a day here).
    s.buy_pass(Some(start(2)), &grace, SO_FAR_PLUS_YEAR, 30_000_000);
    let window_end = start(2) + 365 * DAY;
    assert_eq!(window_end, start(367));
    let i4 = s.publish(POST, 0, Some(window_end));
    let i5 = s.publish(POST, 0, Some(window_end + 1));
    s.chain.settle_at(window_end + 1);
    s.opens_sales(
        &grace,
        s.item(i0),
        3,
        "grace opens a post from before she bought",
    )
    .await;
    s.opens_sales(
        &grace,
        s.item(i4),
        3,
        "grace opens a post made in the last second of her 12 months",
    )
    .await;
    s.refused_sales(
        &grace,
        s.item(i5),
        "grace is refused a post made one second after her 12 months",
    )
    .await;
    s.opens_sales(
        &heidi,
        s.item(i5),
        3,
        "heidi opens that post, she has no end",
    )
    .await;
    s.refused_sales(
        &frank,
        s.item(i4),
        "frank (so far) is refused a post made after he bought",
    )
    .await;
    s.refused_sales(
        &gil,
        s.item(i4),
        "gil (so far) is refused a post made after he bought",
    )
    .await;
    let p367 = s.period(s.ns_sales, 367);
    s.opens_sales(
        &grace,
        &p367,
        3,
        "grace opens the period that starts in the last second of her 12 months",
    )
    .await;
    s.opens_sales(&heidi, &p367, 3, "heidi opens it too").await;
    s.refused_sales(&gil, &p367, "gil (so far) is refused it")
        .await;
    s.chain.settle_at(start(368));
    let p368 = s.period(s.ns_sales, 368);
    s.refused_sales(
        &grace,
        &p368,
        "grace is refused the period that starts one day after her 12 months end",
    )
    .await;
    s.opens_sales(&heidi, &p368, 3, "heidi (forever) opens period 368")
        .await;
    s.refused_sales(&carol, &p368, "carol is refused it").await;

    // Years later: a forever pass still opens the newest post; the others do not.
    let later = start(368) + 2 * 365 * DAY;
    let i6 = s.publish(POST, 0, Some(later));
    s.chain.settle_at(later);
    s.opens_sales(
        &heidi,
        s.item(i6),
        3,
        "two years on, heidi opens the newest post",
    )
    .await;
    s.refused_sales(&grace, s.item(i6), "two years on, grace is refused it")
        .await;
    s.refused_sales(&frank, s.item(i6), "two years on, frank is refused it")
        .await;
    s.opens(
        &heidi,
        &sales,
        &s.period(s.ns_sales, 900),
        "a forever pass opens a later period",
    )
    .await;
}

// ---------------------------------------------------------------- subscriptions

#[tokio::test]
#[ignore = "needs Foundry (anvil, forge, cast) and a built contracts/seal; run with --ignored"]
async fn subscriptions_open_while_paid_and_close_when_they_lapse() {
    let mut s = Story::start().await;
    let sales = s.d.sales.clone();
    let seller = s.seller.clone();
    let plan = s.plan();
    s.sell(
        &seller,
        "setSubscription(bytes32,uint64)",
        &[&plan, &MONTH.to_string()],
    );
    let post_n = s.publish(POST, 0, None);
    let period = s.period(s.ns_sales, 0);

    // The buy sheet's approval: twelve months, so the first renewal goes through.
    let year = MONTH * 12;
    let suba = s.guest("suba (signs up, cancels)", year);
    let subb = s.guest("subb (signs up, is renewed)", year);
    let carol = s.guest("carol (is given two months)", 500_000_000);
    let erin = s.guest(
        "erin (pays for carol, and for nobody's access but carol's)",
        500_000_000,
    );
    let mallory = s.guest("mallory (never pays)", 500_000_000);

    s.sell(
        &suba,
        "subscribe(bytes32,uint256,uint16)",
        &[&plan, &MONTH.to_string(), CUT_BPS],
    );
    s.sell(
        &subb,
        "subscribe(bytes32,uint256,uint16)",
        &[&plan, &MONTH.to_string(), CUT_BPS],
    );
    s.sell(
        &erin,
        "giftMonths(bytes32,address,uint8,uint256,uint16)",
        &[
            &plan,
            &carol.address.to_hex(),
            "2",
            &MONTH.to_string(),
            CUT_BPS,
        ],
    );
    s.chain.settle();
    let (paid_a, paid_b, paid_c) = (
        s.paid_until(&suba),
        s.paid_until(&subb),
        s.paid_until(&carol),
    );
    assert!(paid_c > paid_a + 29 * DAY, "two months were paid for carol");
    // Paid for 30 days, the post and the period are open: a subscription covers all of a plan, now and later.
    for (who, what) in [
        (&suba, "suba"),
        (&subb, "subb"),
        (&carol, "carol (given two months)"),
    ] {
        s.opens_sales(
            who,
            s.item(post_n),
            4,
            &format!("{what} opens the post while paid up"),
        )
        .await;
        s.opens_sales(
            who,
            &period,
            4,
            &format!("{what} opens period 0 while paid up"),
        )
        .await;
    }
    s.refused_sales(
        &erin,
        s.item(post_n),
        "erin, who paid for carol's months, is refused: they are carol's",
    )
    .await;
    s.refused_sales(
        &mallory,
        s.item(post_n),
        "mallory, who never paid, is refused",
    )
    .await;
    let later_post = s.publish(POST, 0, None);
    s.chain.settle();
    s.opens_sales(
        &suba,
        s.item(later_post),
        4,
        "a post made after she signed up opens for suba too",
    )
    .await;

    // Day 20: suba cancels. Nothing is refunded and nothing is cut short: access stays to the end of what she paid.
    s.chain.send_at(
        paid_a - 10 * DAY,
        &suba,
        &sales,
        "cancel(bytes32)",
        &[&plan],
    );
    s.chain.settle_at(paid_a - 9 * DAY);
    s.opens_sales(
        &suba,
        s.item(post_n),
        4,
        "suba cancelled nine days before the end: still opens (no refund, no cut)",
    )
    .await;
    assert_eq!(
        s.paid_until(&suba),
        paid_a,
        "cancelling left the paid time alone"
    );

    // Two days before the end subb is renewed by someone else (the keeper's job): one month is pulled, once.
    s.chain.send_at(
        paid_b - 2 * DAY,
        &erin,
        &sales,
        "renew(bytes32,address)",
        &[&plan, &subb.address.to_hex()],
    );
    let renewed_b = s.paid_until(&subb);
    assert_eq!(renewed_b, paid_b + 30 * DAY, "30 days on from the old end");

    // The last second suba is paid for, and the second after it.
    s.chain.settle_at(paid_a - 1);
    s.opens_sales(
        &suba,
        s.item(post_n),
        4,
        "one second before her paid time ends, suba opens the post",
    )
    .await;
    s.opens_sales(&subb, s.item(post_n), 4, "subb (renewed) opens the post")
        .await;
    s.chain.settle_at(paid_a);
    s.refused_sales(
        &suba,
        s.item(post_n),
        "in the second her paid time ends, suba is refused",
    )
    .await;
    s.refused_sales(&suba, &period, "and refused period 0")
        .await;
    s.opens_sales(&subb, s.item(post_n), 4, "subb, renewed, still opens it")
        .await;
    s.opens_sales(
        &carol,
        s.item(post_n),
        4,
        "carol, paid two months, still opens it",
    )
    .await;

    // Past every end: nobody renewed subb a second time, carol's two months are over.
    let end = renewed_b.max(paid_c);
    s.chain.settle_at(end);
    s.refused_sales(
        &subb,
        s.item(post_n),
        "subb was renewed once and not again: refused at the end",
    )
    .await;
    s.refused_sales(&subb, &period, "subb is refused period 0 too")
        .await;
    s.refused_sales(
        &carol,
        s.item(post_n),
        "carol's two months are over: refused",
    )
    .await;

    // Signing up again opens it again, the same day.
    s.sell(
        &suba,
        "subscribe(bytes32,uint256,uint16)",
        &[&plan, &MONTH.to_string(), CUT_BPS],
    );
    s.chain.settle();
    s.opens_sales(
        &suba,
        s.item(post_n),
        4,
        "suba signs up again: opens the post",
    )
    .await;
    s.refused_sales(&mallory, s.item(post_n), "mallory is still refused")
        .await;
}

// ---------------------------------------------------------------- the shared vectors

/// The content id bytes this crate builds are the bytes of the fixture the contract's tests and the browser code read.
#[test]
fn item_ids_match_the_shared_vectors() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/creaton-core/test-fixtures/access-ids.json");
    let fixture: Value =
        serde_json::from_str(&std::fs::read_to_string(&path).expect("the shared fixture"))
            .expect("json");
    let plan: [u8; 32] = hex::decode(fixture["plan"].as_str().expect("plan"))
        .expect("hex")
        .try_into()
        .expect("32 bytes");
    let ids = fixture["ids"].as_array().expect("ids");
    assert!(ids.len() >= 6, "the fixture lists periods and items");
    let (mut items, mut periods) = (0, 0);
    for v in ids {
        let number: u32 = v["number"].as_str().expect("number").parse().expect("u32");
        let kind = v["kind"].as_str().expect("kind");
        let want = v["id"].as_str().expect("id");
        let got = match kind {
            "item" => {
                items += 1;
                item_content_id(&plan, number)
            }
            "period" => {
                periods += 1;
                plan_content_id(&plan, number)
            }
            other => panic!("unknown kind {other}"),
        };
        assert_eq!(hex::encode(got), want, "{kind} {number}");
        assert_eq!(hex::encode(&got[32..]), v["tail"].as_str().expect("tail"));
        // The reserved bit is what tells them apart.
        let tail = u32::from_be_bytes(got[32..].try_into().expect("4 bytes"));
        assert_eq!(tail & ITEM_BIT != 0, kind == "item", "{kind} {number}");
    }
    assert!(items >= 3 && periods >= 3, "both kinds are in the fixture");
    // And period 7 and item 7 never collide.
    assert_ne!(item_content_id(&plan, 7), plan_content_id(&plan, 7));
}
