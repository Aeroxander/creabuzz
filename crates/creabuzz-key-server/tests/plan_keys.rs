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

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use buzz_evm_auth::{personal_sign_digest, EvmAddress};
use buzz_sealed::protocol::verify_service_info;
use buzz_sealed::seal::dem::Aes256Gcm;
use buzz_sealed::share::{key_from_shares, ShareRequest, ShareResponse};
use buzz_sealed::{
    header_to_base64, paywall_namespace, plan_content_id, seal_content, Operator, SealedContent,
    CONTENT_ID_LENGTH,
};
use k256::ecdsa::SigningKey;
use serde_json::Value;

const CHAIN_ID: u64 = 31_337;
const PERIOD_SECS: u64 = 86_400;
const THRESHOLD: u8 = 2;

/// Anvil's well-known development keys: founder A, founder B, then the people in the story.
const KEYS: [&str; 7] = [
    "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
    "7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
    "47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
    "8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
    "92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
];

// ---------------------------------------------------------------- tools and processes

fn tool(name: &str) -> PathBuf {
    if let Ok(dir) = std::env::var("SEAL_TOOLS_DIR") {
        return Path::new(&dir).join(name);
    }
    if let Ok(home) = std::env::var("HOME") {
        let p = Path::new(&home).join(".foundry/bin").join(name);
        if p.exists() {
            return p;
        }
    }
    PathBuf::from(name)
}

fn seal_project() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/seal")
}

fn free_port() -> u16 {
    let l = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
    l.local_addr().expect("addr").port()
}

/// Runs a tool to completion and returns its trimmed stdout; a failure is a test failure with the tool's own words.
fn run(program: &str, args: &[&str], dir: Option<&Path>, env: &[(&str, &str)]) -> String {
    let mut cmd = Command::new(tool(program));
    cmd.args(args);
    if let Some(d) = dir {
        cmd.current_dir(d);
    }
    for (k, v) in env {
        cmd.env(k, v);
    }
    let out = cmd
        .output()
        .unwrap_or_else(|e| panic!("cannot run {program}: {e}"));
    assert!(
        out.status.success(),
        "{program} {args:?} failed:\n{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

struct Person {
    name: &'static str,
    key_hex: &'static str,
    key: SigningKey,
    address: EvmAddress,
}

impl Person {
    fn new(name: &'static str, key_hex: &'static str) -> Self {
        let key = SigningKey::from_slice(&hex::decode(key_hex).expect("hex")).expect("key");
        let address = EvmAddress::from_verifying_key(key.verifying_key());
        Self {
            name,
            key_hex,
            key,
            address,
        }
    }

    fn sign(&self, message: &str) -> String {
        let digest = personal_sign_digest(message.as_bytes());
        let (sig, recid) = self.key.sign_prehash_recoverable(&digest);
        let mut bytes = sig.to_bytes().to_vec();
        bytes.push(if recid.is_y_odd() { 28 } else { 27 });
        format!("0x{}", hex::encode(bytes))
    }
}

struct Chain {
    child: Child,
    rpc: String,
}

impl Chain {
    fn start() -> Self {
        let port = free_port();
        let child = Command::new(tool("anvil"))
            .args([
                "--port",
                &port.to_string(),
                "--slots-in-an-epoch",
                "1",
                "--silent",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("start anvil (Foundry must be installed)");
        let chain = Self {
            child,
            rpc: format!("http://127.0.0.1:{port}"),
        };
        let started = Instant::now();
        while Command::new(tool("cast"))
            .args(["chain-id", "--rpc-url", &chain.rpc])
            .output()
            .map(|o| !o.status.success())
            .unwrap_or(true)
        {
            assert!(
                started.elapsed() < Duration::from_secs(20),
                "anvil did not start"
            );
            std::thread::sleep(Duration::from_millis(100));
        }
        chain
    }

    fn cast(&self, args: &[&str]) -> String {
        let mut full: Vec<&str> = args.to_vec();
        full.extend(["--rpc-url", &self.rpc]);
        run("cast", &full, None, &[])
    }

    fn send(&self, who: &Person, to: &str, sig: &str, args: &[&str]) {
        let mut full = vec!["send", to, sig];
        full.extend_from_slice(args);
        full.extend(["--private-key", who.key_hex]);
        self.cast(&full);
    }

    /// Mines blocks so the `safe` block (one behind the newest here) holds everything sent so far.
    fn settle(&self) {
        self.cast(&["rpc", "evm_mine"]);
        self.cast(&["rpc", "evm_mine"]);
    }

    fn pass_a_period(&self) {
        self.cast(&["rpc", "evm_increaseTime", &PERIOD_SECS.to_string()]);
        self.settle();
    }
}

impl Drop for Chain {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

struct Deployed {
    usd: String,
    access: String,
    plan_a: [u8; 32],
    plan_b: [u8; 32],
    treasury_a: String,
    treasury_b: String,
    shares_a: String,
}

fn deploy(chain: &Chain) -> Deployed {
    let dir = seal_project();
    run(
        "forge",
        &[
            "script",
            "script/DeploySpike.s.sol",
            "--rpc-url",
            &chain.rpc,
            "--broadcast",
        ],
        Some(&dir),
        &[
            ("FOUNDER_A_KEY", &format!("0x{}", KEYS[0])),
            ("FOUNDER_B_KEY", &format!("0x{}", KEYS[1])),
            ("PERIOD", &PERIOD_SECS.to_string()),
        ],
    );
    let json: Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join(format!("deployments/seal-spike-{CHAIN_ID}.json")))
            .expect("deployment file"),
    )
    .expect("json");
    let text = |k: &str| {
        json[k]
            .as_str()
            .unwrap_or_else(|| panic!("missing {k}"))
            .to_string()
    };
    let bytes32 = |k: &str| -> [u8; 32] {
        hex::decode(text(k).trim_start_matches("0x"))
            .expect("hex")
            .try_into()
            .expect("32 bytes")
    };
    Deployed {
        usd: text("usd"),
        access: text("access"),
        plan_a: bytes32("planA"),
        plan_b: bytes32("planB"),
        treasury_a: text("treasuryA"),
        treasury_b: text("treasuryB"),
        shares_a: text("sharesA"),
    }
}

/// A person backs a plan: takes play dollars from the faucet, approves them and joins the pot.
fn back(chain: &Chain, d: &Deployed, who: &Person, treasury: &str) {
    let amount = "100000000"; // 100 play dollars (6 decimals)
    let me = who.address.to_hex();
    chain.send(who, &d.usd, "faucet()", &[]);
    chain.send(who, &d.usd, "approve(address,uint256)", &[treasury, amount]);
    chain.send(
        who,
        treasury,
        "join(uint256,uint256,address)",
        &[amount, "0", &me],
    );
}

// ---------------------------------------------------------------- key servers

struct Server {
    port: u16,
    seed: [u8; 32],
    service_id: [u8; 32],
    child: Option<Child>,
}

impl Server {
    fn new() -> Self {
        Self {
            port: free_port(),
            seed: rand::random(),
            service_id: rand::random(),
            child: None,
        }
    }

    fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    fn start(&mut self, rpc: &str, access: &str) {
        assert!(self.child.is_none(), "already running");
        let child = Command::new(env!("CARGO_BIN_EXE_creabuzz-key-server"))
            .env("CREABUZZ_KS_SEED", hex::encode(self.seed))
            .env("CREABUZZ_KS_SERVICE_ID", hex::encode(self.service_id))
            .env("CREABUZZ_KS_CHAIN_ID", CHAIN_ID.to_string())
            .env("CREABUZZ_KS_PAYWALLS", access)
            .env("CREABUZZ_KS_RPC_URL", rpc)
            .env("CREABUZZ_KS_BLOCK_TAG", "safe")
            .env("CREABUZZ_KS_BIND", format!("127.0.0.1:{}", self.port))
            .env("CREABUZZ_KS_IP_PER_MIN", "0")
            .env("CREABUZZ_KS_BUYER_PER_MIN", "0")
            .env("CREABUZZ_KS_ACCESS_CACHE", "0")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("start key server");
        self.child = Some(child);
        let started = Instant::now();
        loop {
            if std::net::TcpStream::connect(("127.0.0.1", self.port)).is_ok() {
                return;
            }
            assert!(
                started.elapsed() < Duration::from_secs(20),
                "key server did not start"
            );
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    fn stop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop();
    }
}

// ---------------------------------------------------------------- the client side

/// Why one server did not give a share.
#[derive(Debug)]
enum Refusal {
    /// The server answered no, with its status and words.
    Said { status: u16, body: String },
    /// The server did not answer at all.
    Unreachable(String),
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Said { status, body } => write!(f, "refused with {status}: {body}"),
            Self::Unreachable(e) => write!(f, "did not answer: {e}"),
        }
    }
}

/// Why a key could not be recovered.
#[derive(Debug)]
enum Recover {
    /// Fewer than the threshold of servers gave a share.
    TooFew {
        answered: usize,
        needed: usize,
        of: usize,
        why: Vec<String>,
    },
    /// Enough shares came, but they do not open the content.
    WrongKey,
}

impl std::fmt::Display for Recover {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TooFew {
                answered,
                needed,
                of,
                why,
            } => write!(
                f,
                "only {answered} of {of} key servers gave a share, {needed} are needed ({})",
                why.join("; ")
            ),
            Self::WrongKey => write!(f, "the shares do not open this content"),
        }
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_secs()
}

/// What one request names. `content_id` is what the buyer asks access for; `header` is the sealed header sent along.
struct Ask<'a> {
    access: &'a str,
    content_id: [u8; CONTENT_ID_LENGTH],
    header: &'a str,
}

async fn fetch_share(
    http: &reqwest::Client,
    server: &Server,
    who: &Person,
    ask: &Ask<'_>,
) -> Result<(u8, [u8; 32]), Refusal> {
    let reply = nostr::Keys::generate();
    let mut req = ShareRequest {
        chain_id: CHAIN_ID,
        paywall: ask.access.to_string(),
        buyer: who.address.to_hex(),
        content_id: hex::encode(ask.content_id),
        header: ask.header.to_string(),
        reply_key: reply.public_key().to_hex(),
        issued_at: now_secs(),
        signature: String::new(),
    };
    req.signature = who.sign(&req.signing_message());
    let resp = http
        .post(format!("{}/v1/fetch_share", server.url()))
        .json(&req)
        .send()
        .await
        .map_err(|e| {
            Refusal::Unreachable(e.to_string().lines().next().unwrap_or("").to_string())
        })?;
    let status = resp.status().as_u16();
    let body = resp.text().await.unwrap_or_default();
    if status != 200 {
        return Err(Refusal::Said { status, body });
    }
    let resp: ShareResponse = serde_json::from_str(&body).expect("share response");
    let eph = nostr::PublicKey::from_hex(&resp.ephemeral_key).expect("ephemeral key");
    let plain = nostr::nips::nip44::decrypt(reply.secret_key(), &eph, &resp.share).expect("nip44");
    let share: [u8; 32] = hex::decode(plain)
        .expect("hex")
        .try_into()
        .expect("32 bytes");
    Ok((resp.index, share))
}

/// Asks every listed server in turn for its share and opens the sealed period key with the first `THRESHOLD`.
async fn recover(
    http: &reqwest::Client,
    servers: &[&Server],
    who: &Person,
    ask: &Ask<'_>,
    sealed: &SealedContent,
) -> Result<[u8; 32], Recover> {
    let mut shares = Vec::new();
    let mut why = Vec::new();
    for s in servers {
        match fetch_share(http, s, who, ask).await {
            Ok(share) => shares.push(share),
            Err(e) => why.push(format!("{}: {e}", s.url())),
        }
    }
    // A real client reads the threshold from the sealed header, never from its own settings.
    let needed = sealed.header.threshold as usize;
    if shares.len() < needed {
        return Err(Recover::TooFew {
            answered: shares.len(),
            needed,
            of: servers.len(),
            why,
        });
    }
    let key = key_from_shares(&sealed.header, &shares).map_err(|_| Recover::WrongKey)?;
    let plain = Aes256Gcm::decrypt(&sealed.ciphertext, &ask.content_id, &key)
        .map_err(|_| Recover::WrongKey)?;
    plain.try_into().map_err(|_| Recover::WrongKey)
}

/// True when `who` is refused by every one of `servers` with a 403 that names the content id.
async fn refused_by_all(
    http: &reqwest::Client,
    servers: &[&Server],
    who: &Person,
    ask: &Ask<'_>,
) -> bool {
    for s in servers {
        match fetch_share(http, s, who, ask).await {
            Err(Refusal::Said { status: 403, body })
                if body.contains(&hex::encode(ask.content_id)) => {}
            other => {
                eprintln!(
                    "  expected {} to get a 403 from {}, got {other:?}",
                    who.name,
                    s.url()
                );
                return false;
            }
        }
    }
    true
}

fn seal_period(
    ns: buzz_sealed::ObjectID,
    plan: &[u8; 32],
    period: u32,
    ops: &[Operator],
) -> ([u8; 32], [u8; CONTENT_ID_LENGTH], SealedContent, String) {
    let period_key: [u8; 32] = rand::random();
    let cid = plan_content_id(plan, period);
    let sealed = seal_content(ns, cid, ops, THRESHOLD, &period_key).expect("seal");
    assert_eq!(
        sealed.header.threshold, THRESHOLD,
        "the header must carry the threshold asked for"
    );
    let header = header_to_base64(&sealed.header).expect("header");
    (period_key, cid, sealed, header)
}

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

fn hex32(b: &[u8; 32]) -> String {
    format!("0x{}", hex::encode(b))
}
