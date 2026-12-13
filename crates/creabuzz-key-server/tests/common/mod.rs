//! Shared harness of the chain tests: anvil, the deployed contracts, real key server processes and a client that
//! signs requests and recovers sealed keys. Nothing in the access path is mocked.

#![allow(dead_code)] // each test binary uses a part of it

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use buzz_evm_auth::{personal_sign_digest, EvmAddress};
use buzz_sealed::seal::dem::Aes256Gcm;
use buzz_sealed::share::{key_from_shares, ShareRequest, ShareResponse};
use buzz_sealed::{
    header_to_base64, plan_content_id, seal_content, Operator, SealedContent, CONTENT_ID_LENGTH,
};
use k256::ecdsa::SigningKey;
use serde_json::Value;

pub const CHAIN_ID: u64 = 31_337;
pub const PERIOD_SECS: u64 = 86_400;
pub const THRESHOLD: u8 = 2;
/// What a node and `forge script` are told to allow for a contract's size (same number as `scripts/seal-deploy-size.mjs`).
pub const CODE_SIZE_LIMIT: u64 = 49_152;

/// Anvil's well-known development keys: founder A, founder B, then the people in the story.
pub const KEYS: [&str; 7] = [
    "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    "59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    "5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
    "7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
    "47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
    "8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
    "92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
];

// ---------------------------------------------------------------- tools and processes

pub fn tool(name: &str) -> PathBuf {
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

pub fn seal_project() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../contracts/seal")
}

pub fn free_port() -> u16 {
    let l = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
    l.local_addr().expect("addr").port()
}

/// Runs a tool to completion and returns its trimmed stdout; a failure is a test failure with the tool's own words.
pub fn run(program: &str, args: &[&str], dir: Option<&Path>, env: &[(&str, &str)]) -> String {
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

#[derive(Clone)]
pub struct Person {
    pub name: String,
    pub key_hex: String,
    pub key: SigningKey,
    pub address: EvmAddress,
}

impl Person {
    pub fn new(name: &str, key_hex: &str) -> Self {
        let key = SigningKey::from_slice(&hex::decode(key_hex).expect("hex")).expect("key");
        let address = EvmAddress::from_verifying_key(key.verifying_key());
        Self {
            name: name.to_string(),
            key_hex: key_hex.to_string(),
            key,
            address,
        }
    }

    /// A person nobody has a key for yet: a random key, so a story can have as many people as it needs.
    pub fn fresh(name: &str) -> Self {
        let secret: [u8; 32] = rand::random();
        Self::new(name, &hex::encode(secret))
    }

    pub fn sign(&self, message: &str) -> String {
        let digest = personal_sign_digest(message.as_bytes());
        let (sig, recid) = self.key.sign_prehash_recoverable(&digest);
        let mut bytes = sig.to_bytes().to_vec();
        bytes.push(if recid.is_y_odd() { 28 } else { 27 });
        format!("0x{}", hex::encode(bytes))
    }
}

pub struct Chain {
    pub child: Child,
    pub rpc: String,
}

impl Chain {
    pub fn start() -> Self {
        let port = free_port();
        let child = Command::new(tool("anvil"))
            .args([
                "--port",
                &port.to_string(),
                "--slots-in-an-epoch",
                "1",
                // AccessSales is over the 24,576 bytes of EIP-170 until the owner decides its size (scripts/seal-deploy-size.mjs).
                "--code-size-limit",
                &CODE_SIZE_LIMIT.to_string(),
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

    pub fn cast(&self, args: &[&str]) -> String {
        let mut full: Vec<&str> = args.to_vec();
        full.extend(["--rpc-url", &self.rpc]);
        run("cast", &full, None, &[])
    }

    pub fn send(&self, who: &Person, to: &str, sig: &str, args: &[&str]) {
        let mut full = vec!["send", to, sig];
        full.extend_from_slice(args);
        full.extend(["--private-key", &who.key_hex]);
        self.cast(&full);
    }

    /// Mines blocks so the `safe` block (one behind the newest here) holds everything sent so far.
    pub fn settle(&self) {
        self.cast(&["rpc", "evm_mine"]);
        self.cast(&["rpc", "evm_mine"]);
    }

    pub fn pass_a_period(&self) {
        self.cast(&["rpc", "evm_increaseTime", &PERIOD_SECS.to_string()]);
        self.settle();
    }

    /// Gives a person gas money (anvil's own accounts have it, a fresh key does not).
    pub fn fund(&self, who: &Person) {
        self.cast(&[
            "rpc",
            "anvil_setBalance",
            &who.address.to_hex(),
            "0x56bc75e2d63100000", // 100 ether
        ]);
    }

    /// The time of the newest block, in seconds.
    pub fn now(&self) -> u64 {
        self.cast(&["block", "latest", "--field", "timestamp"])
            .parse()
            .expect("block time")
    }

    /// Makes the next block carry exactly this time (anvil refuses a time before the newest block's).
    pub fn next_block_at(&self, time: u64) {
        self.cast(&["rpc", "evm_setNextBlockTimestamp", &time.to_string()]);
    }

    /// Sends a transaction in a block of exactly this time.
    pub fn send_at(&self, time: u64, who: &Person, to: &str, sig: &str, args: &[&str]) {
        self.next_block_at(time);
        self.send(who, to, sig, args);
    }

    /// Mines so that the `safe` block (the one the servers read) has exactly this time and holds everything sent so far:
    /// one empty block at `time`, then one a second later.
    pub fn settle_at(&self, time: u64) {
        self.next_block_at(time);
        self.cast(&["rpc", "evm_mine"]);
        self.cast(&["rpc", "evm_mine"]);
    }

    /// A read-only call, the answer as printed by `cast` (first word only: `cast` appends a readable form to numbers).
    pub fn call(&self, to: &str, sig: &str, args: &[&str]) -> String {
        let mut full = vec!["call", to, sig];
        full.extend_from_slice(args);
        self.cast(&full)
    }
}

impl Drop for Chain {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub struct Deployed {
    pub usd: String,
    pub launcher: String,
    pub access: String,
    /// The `AccessSales` contract: items, passes and subscriptions. Its owner and the runner of plan A is founder A.
    pub sales: String,
    pub plan_a: [u8; 32],
    pub plan_b: [u8; 32],
    pub treasury_a: String,
    pub treasury_b: String,
    pub shares_a: String,
}

pub fn deploy(chain: &Chain) -> Deployed {
    let dir = seal_project();
    // One file per chain, so two tests that run side by side never read each other's addresses.
    let fixture = format!(
        "deployments/seal-story-{}.json",
        chain.rpc.rsplit(':').next().expect("port")
    );
    run(
        "forge",
        &[
            "script",
            "script/DeploySpike.s.sol",
            "--rpc-url",
            &chain.rpc,
            "--broadcast",
            "--code-size-limit",
            &CODE_SIZE_LIMIT.to_string(),
        ],
        Some(&dir),
        &[
            ("FOUNDER_A_KEY", &format!("0x{}", KEYS[0])),
            ("FOUNDER_B_KEY", &format!("0x{}", KEYS[1])),
            ("PERIOD", &PERIOD_SECS.to_string()),
            ("FIXTURE_FILE", &fixture),
        ],
    );
    let json: Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join(&fixture)).expect("deployment file"),
    )
    .expect("json");
    let _ = std::fs::remove_file(dir.join(&fixture));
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
        launcher: text("launcher"),
        access: text("access"),
        sales: text("sales"),
        plan_a: bytes32("planA"),
        plan_b: bytes32("planB"),
        treasury_a: text("treasuryA"),
        treasury_b: text("treasuryB"),
        shares_a: text("sharesA"),
    }
}

/// The second `plan` was launched at (period 0 starts then; period `p` starts `p * PERIOD_SECS` later).
pub fn launched_at(chain: &Chain, d: &Deployed, plan: &[u8; 32]) -> u64 {
    let project = chain.call(
        &d.launcher,
        "projectByKey(bytes32)((address,address,address,address,address,uint64))",
        &[&hex32(plan)],
    );
    // `(founder, shares, team, treasury, vester, 1700000000 [1.7e9])`
    project
        .trim_end_matches(')')
        .rsplit(", ")
        .next()
        .and_then(|last| last.split_whitespace().next())
        .and_then(|n| n.parse().ok())
        .unwrap_or_else(|| panic!("cannot read launchedAt from {project}"))
}

/// A person backs a plan: takes play dollars from the faucet, approves them and joins the pot.
pub fn back(chain: &Chain, d: &Deployed, who: &Person, treasury: &str) {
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

pub struct Server {
    pub port: u16,
    pub seed: [u8; 32],
    pub service_id: [u8; 32],
    pub child: Option<Child>,
}

impl Server {
    pub fn new() -> Self {
        Self {
            port: free_port(),
            seed: rand::random(),
            service_id: rand::random(),
            child: None,
        }
    }

    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    pub fn start(&mut self, rpc: &str, access: &str) {
        self.start_with(rpc, access, &[("CREABUZZ_KS_BLOCK_TAG", "safe")]);
    }

    /// Starts the server with the given confirmation settings (`CREABUZZ_KS_CONFIRM` and its companions, or the block tag).
    pub fn start_with(&mut self, rpc: &str, access: &str, confirm: &[(&str, &str)]) {
        assert!(self.child.is_none(), "already running");
        let child = Command::new(env!("CARGO_BIN_EXE_creabuzz-key-server"))
            .env("CREABUZZ_KS_SEED", hex::encode(self.seed))
            .env("CREABUZZ_KS_SERVICE_ID", hex::encode(self.service_id))
            .env("CREABUZZ_KS_CHAIN_ID", CHAIN_ID.to_string())
            .env("CREABUZZ_KS_PAYWALLS", access)
            .env("CREABUZZ_KS_RPC_URL", rpc)
            .envs(confirm.iter().copied())
            .env("CREABUZZ_KS_BIND", format!("127.0.0.1:{}", self.port))
            .env("CREABUZZ_KS_IP_PER_MIN", "0")
            .env("CREABUZZ_KS_BUYER_PER_MIN", "0")
            .env("CREABUZZ_KS_ACCESS_CACHE", "0")
            // The server logs to stdout. `KS_LOG=1 cargo test ... -- --nocapture` shows what the servers say (they log refusals and node failures).
            .stdout(if std::env::var("KS_LOG").is_ok() {
                Stdio::inherit()
            } else {
                Stdio::null()
            })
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

    pub fn stop(&mut self) {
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
pub enum Refusal {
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
pub enum Recover {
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

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock")
        .as_secs()
}

/// What one request names. `content_id` is what the buyer asks access for; `header` is the sealed header sent along.
pub struct Ask<'a> {
    pub access: &'a str,
    pub content_id: [u8; CONTENT_ID_LENGTH],
    pub header: &'a str,
}

pub async fn fetch_share(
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
pub async fn recover(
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
pub async fn refused_by_all(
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

pub fn seal_period(
    ns: buzz_sealed::ObjectID,
    plan: &[u8; 32],
    period: u32,
    ops: &[Operator],
) -> ([u8; 32], [u8; CONTENT_ID_LENGTH], SealedContent, String) {
    seal_id(ns, plan_content_id(plan, period), ops)
}

/// Seals a fresh random 32-byte key to the servers for any content id (a period's or an item's).
pub fn seal_id(
    ns: buzz_sealed::ObjectID,
    cid: [u8; CONTENT_ID_LENGTH],
    ops: &[Operator],
) -> ([u8; 32], [u8; CONTENT_ID_LENGTH], SealedContent, String) {
    let period_key: [u8; 32] = rand::random();
    let sealed = seal_content(ns, cid, ops, THRESHOLD, &period_key).expect("seal");
    assert_eq!(
        sealed.header.threshold, THRESHOLD,
        "the header must carry the threshold asked for"
    );
    let header = header_to_base64(&sealed.header).expect("header");
    (period_key, cid, sealed, header)
}

pub fn hex32(b: &[u8; 32]) -> String {
    format!("0x{}", hex::encode(b))
}

/// The top bit of a content id's last four bytes: set, the id names an item for sale; clear, a plan period
/// (`docs/next-version/ACCESS-AND-PAYMENTS.md` 2.1).
pub const ITEM_BIT: u32 = 0x8000_0000;

/// The content id of item `number` of `plan`: the plan, then the number with the reserved bit set. The same bytes as
/// `itemContentId` in `packages/creaton-core/src/storage/access-ids.ts` and `itemId` on the sales contract; a test reads
/// the shared vectors in `packages/creaton-core/test-fixtures/access-ids.json` to hold the three together.
pub fn item_content_id(plan: &[u8; 32], number: u32) -> [u8; CONTENT_ID_LENGTH] {
    assert_eq!(
        number & ITEM_BIT,
        0,
        "item numbers stop below the reserved bit"
    );
    plan_content_id(plan, ITEM_BIT | number)
}
