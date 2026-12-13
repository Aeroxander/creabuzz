# Selling access: one-time buys, passes, subscriptions and backing

Status: **designed, and built up to step 14 of section 6, plus step 0.** Steps 0 to 14 exist and were run, except that step 11 and step 12 ran against a stand-in chain and not a real one: CORS on the key server (0), the ids in core (1), the
`AccessSales` contract (2 to 6; 23,720 bytes of runtime code, 856 under the 24,576 limit, measured), its gas pins and deploy
script (7), the generated ABI and the core reads (8) the key desk and plain-words copy (9) the key-server story on a local chain (10) the creator's Selling card (11; the publish step and "Sell older posts" of it are not built) and the buyer's screens (12: Buy on a locked video, pass and subscribe, gift, the library, the subscription card; the lock a first-time buyer needs has no published source yet, see its note). The renewal keeper (13) is built too: a script, `scripts/access-keeper.mjs`. The browser proof (14) is built: `scripts/access-sales-proof.mjs`. **Not built:** step 15 (outside review) and step 16 (the test-network launch, hosting included).
Each "Built, step N" note in section 6 says what was measured and where it departs from the text above it. Branch `pay`,
from `pin`.

Reads with [SEAL-SPIKE.md](SEAL-SPIKE.md) (the key servers and the access question), [BACKING-HISTORY.md](BACKING-HISTORY.md)
(how backers keep periods), [LIVE-VIDEO.md](LIVE-VIDEO.md) (step 4, backers-only lives) and
[STORAGE-PRIVATE-AND-PAY.md](STORAGE-PRIVATE-AND-PAY.md). **Nothing here is metered**: no price per second and no price per
megabyte is designed or implied. Those questions (7.19 to 7.24 in STORAGE-PRIVATE-AND-PAY.md) stay open for the owner.
Launching on Robinhood Chain (chain facts, the dollar token, gas, finality, risks): [ROBINHOOD-CHAIN.md](ROBINHOOD-CHAIN.md).
Operators who pull renewals for a slice of the platform's part, and gasless signed buys: [OPERATOR-RENEWALS.md](OPERATOR-RENEWALS.md) (built in wave 3a; the sales contract is now over the Ethereum size limit, an owner decision is pending, see its Current state).
The published lock a first-time buyer needs, the operator-aware keeper with a per-operator tally, and the key server's time-based confirmation rule (wave 3b built the buyer's side and the creator's logic; wave 3c wires the creator's price field, wallet press, "Finish posting" and the Selling card's count into the web composer, on stand-ins only: see "Built, D1" and "Built, D2" there): [LOCK-AND-KEEPER.md](LOCK-AND-KEEPER.md).

Sections 1, 4 (except 4.5), 8.1 and 8.2 are written for the owner. Sections 2, 3, 4.5, 5, 6, 7 and 8.3 are for the people
who will build it and use engineers' words where they must. The exact byte layouts, file lists, error and event lists,
interface and storage are in the "Technical details" disclosure at the end.

### The owner's decisions, and where each one is built

These five were decided by the owner ("go with your recommendations") and are the test for this whole note. If a row says
"not yet", the design does not do it yet.

| # | Decision, in the owner's words | Where it is designed | The test or guard that holds it |
|---|---|---|---|
| D1 | The creator chooses each pass's reach: everything so far, everything so far plus the next 12 months, or everything forever | 1 (the five ways), 2.2 (rows), 3.4 (passes) | Step 4: a pass boundary one second either side; a price of 0 means "scope not offered" |
| D2 | No refunds. Cancelling a subscription keeps access to the end of the paid period | 3.6 (Cancel, Resume) | Step 5: cancel stops pulls and leaves `paid_until` alone; step 4: the ABI has no refund or transfer function |
| D3 | Backers and paying customers are separate; each item has "backers get this free" | 2.2 (notes), 3.7 | Step 2: a backer opens an item and a period with no switch written; with the switch off a backer gets nothing; differential fuzz against PlanAccess |
| D4 | A fixed split is shown before paying: creator, platform, key operators, storage operators; defaults the owner can change | 3.3 (table, defaults), 4.2 (the sheet) | Step 3: the split vectors (including the dust cases) shared with the app; step 6: caps and the 14-day notice. **Partly not yet:** the key and storage parts cannot be paid out until their networks exist (section 5), so at launch they are 0 |
| D5 | Gifting is allowed; no reselling; access is bound to an address and cannot be moved | 3.5 | Step 4: a gift gives `to` and not the payer; no function moves access |

---

## 1. The short version

### What people can do

**A viewer** can open a post in five ways: buy that one post, buy a pass, subscribe, back the project, or (when the creator
allows it) watch it free. They see the price and who gets which part of it **before** they pay. They can buy for someone
else as a gift. What they own, and until when, is in one list ("My library"). Cancelling a subscription keeps access to the
end of the month already paid. There are no refunds.

**A creator** (a project's runner) sets a price per post, up to three pass prices, and one monthly subscription price. For
each post they choose whether backers of the project get it free. They choose what each pass covers: everything so far,
everything so far plus the next 12 months, or everything forever. **The creator's side is 90% of every sale by default,
but by default that money goes into the project's pot, not into the creator's pocket.** Backers hold a claim on the pot
(they take their slice out when they leave), and the team reaches it only through a small daily allowance (at most 0.20% of
the pot a day). Only if the creator chooses an address does the creator side go to that address, and then they can take it at
once. The table below shows the two routes with numbers, and decision O3 asks the owner to choose the default.

**An operator** (a key server or a storage provider) is meant to earn a fixed percentage of each sale, set aside for them in
the contract and claimed from there. There is no per-byte or per-second metering: the cut is a percentage of the price.
**At launch nobody is paid from these two parts, because the key network and the storage network that would receive them do
not exist yet** (section 5). So at launch their parts are 0, the creator side is 95%, and the buy sheet shows only the lines
that are paid. The percentages below are the target once those networks exist.

### The five ways

| Way | What you pay | What you get | For how long | Who may use it |
|---|---|---|---|---|
| Buy a post | The post's price, once | That one post | You keep the right to open it, tied to your address. Creaton cannot make the creator or a storage provider keep the video online | Anyone; can be a gift |
| Pass: everything so far | The pass price, once | Every post that exists when you buy | Your right to open them stays (same limit on storage) | Anyone; can be a gift |
| Pass: so far plus the next 12 months | The pass price, once | Everything so far, and every post made in the 365 days after you buy | Your right to open those posts stays (same limit) | Anyone; can be a gift |
| Pass: everything forever | The pass price, once | Every post, now and in future | Your right to open every post stays (same limit) | Anyone; can be a gift |
| Subscribe | The monthly price, every 30 days | Every post, existing and future | While the subscription is paid up | Yourself; months can be gifted |
| Back the project | Join the project's pot (as today) | Posts the creator marks "backers get this free", for the periods you were seen backing | Same rules as today | Backers |
| Free | Nothing | A post the creator marked free | For as long as the creator leaves it free | Anyone who signs in |

(Five ways: a bought post, a pass, a subscription, backing, and free. The pass has three scopes, so it takes three rows; the creator chooses which scopes to offer.)

**What stays true for all of them.** Access is bound to an address and cannot be moved to another address or resold. A key
you have already fetched cannot be taken back: if you cancel, access to **new** keys stops, and the keys already on your
devices stay. A person can still record a screen or pass a key on; the screens must not promise copy protection.

### One worked example per way

Target split (a table of defaults the owner can change, section 3.3): creator side 90%, Creaton 5%, people who keep the keys
2%, people who store the video 3%. Amounts in dollars. "Creator side" means the creator's part: it goes **to the project's
pot** unless the creator chose an address (next table).

| Way | Price | Creator side (to the project's pot, or to an address if chosen) | Creaton gets | Key keepers get | Storage keepers get | Note |
|---|---|---|---|---|---|---|
| Buy a post | 4.00 | 3.60 | 0.20 | 0.08 | 0.12 | Ana buys it for herself |
| Gift of a post | 4.00 | 3.60 | 0.20 | 0.08 | 0.12 | Ana pays; Ben can watch; Ana cannot |
| Pass, everything so far | 20.00 | 18.00 | 1.00 | 0.40 | 0.60 | Covers posts that exist now |
| Pass, so far plus 12 months | 40.00 | 36.00 | 2.00 | 0.80 | 1.20 | Covers posts up to 365 days later |
| Pass, everything forever | 80.00 | 72.00 | 4.00 | 1.60 | 2.40 | Covers posts for good |
| Subscribe, one month | 8.00 | 7.20 | 0.40 | 0.16 | 0.24 | Same split on every renewal |
| Back the project | 50.00 joined | 0 from sales | 1.00 join fee (today's 2%) | 0 | 0 | The money goes into the pot, as today; this design changes none of it |
| Free | 0.00 | 0 | 0 | 0 | 0 | |

**At launch** the key and storage parts are 0 (nobody can be paid from them yet), so the same sales split like this:

| Way | Price | Creator side | Creaton gets |
|---|---|---|---|
| Buy a post | 4.00 | 3.80 | 0.20 |
| Pass, everything so far | 20.00 | 19.00 | 1.00 |
| Subscribe, one month | 8.00 | 7.60 | 0.40 |

**Where the creator side goes, and what it means on day 1 and day 30.** Example: 100 subscribers each pay 8.00 on day 0, so
the creator side at launch is 760.00. The numbers are arithmetic from the pot's rules, not a measurement, and assume the
pot's time unit is 28 days (an assumption: it is a project setting) and the team draws every day at the top rate.

| Route | Day 0 | Day 1 | Day 30 | Who has a claim |
|---|---|---|---|---|
| Into the project's pot (default) | 760.00 is added to the pot's "arriving" part | About 27.14 has reached the pot; the team can have drawn at most about 0.05 of it | All 760.00 is in the pot; the team can have drawn at most about 25 of it in total | Backers and the team's own shares, pro rata, whenever they leave. The creator owns only their own slice of the pot |
| To the creator's address (chosen, 7 days' notice) | 760.00 can be claimed at once, by anyone calling `claim`, and is sent to the address | Already in the creator's hands | Already in the creator's hands | The creator alone |

The first route suits a project that wants its backers to share in sales. The second suits a creator who wants cash. Neither
is decided: this is O3.

### What is not built, and what is not promised

- What exists is the contract and its tests, the ids, ABI, reads, desk and copy in core (steps 1 to 9); the screens, the key
  server changes, the renewal keeper, the browser proof and the test-network launch (steps 0 and 10 to 16) do not. Section 6 is
  the build order.
- No copy protection, no refunds, no resale, no per-second or per-megabyte price.
- Real money is not decided: the test network uses play dollars (STORAGE-PRIVATE-AND-PAY.md 7.24).
- Who runs the key servers, how many, and how many must agree is **open** (SEAL-SPIKE.md, Risks, item 7), and nothing
  hosts them, the renewal keeper or a deployed contract on the test network yet (build step 16, decisions O14 and O15).
- How the operators' shares are split among them is not built (section 5); at launch their parts are 0.
- **No promise that a bought video stays online.** A buyer keeps the right to open a post. Whether the video file is still
  stored is up to the creator and their storage providers; nothing obliges anyone to keep it, and who would pay to keep
  bought videos stored is not decided (O13).

---

## 2. The access rule

**One rule decides who may get a key: the contract says yes.** Today the question is "does this person back plan P in period
p?" (`PlanAccess.hasAccess`). The new question is the same call with a wider answer.

### 2.1 The content id: same 36 bytes, one reserved bit

A content id today is 36 bytes: the plan's 32-byte pot key, then a 4-byte big-endian number called the period. The key
server, the sealed header, the signed request text, the JavaScript parsers and the vectors all assume exactly 36 bytes.
So the new id keeps **exactly 36 bytes** and gives the top bit of the 4-byte number a meaning: bit 0 is a period (as
today), bit 1 is an item (a post for sale). No real plan reaches the top bit with periods (it is about 176 million years of
30-day months).

The layout, with examples and the options that were rejected, is in the Technical details (section J). Nothing that was
valid before changes meaning under PlanAccess, because PlanAccess is not changed at all (it never sees the sales contract).
The new contract is the only reader of the reserved bit.

### 2.2 The decision table: `hasAccess(address user, bytes id)`

Answers `false`, never a revert, for: a length other than 36, the zero address, a plan the Launcher does not know, a plan whose
dollar is not this contract's dollar, an item number that is not published, a period that has not started. A "yes" from any
row is a yes. Rows are checked cheapest first (the seller row needs an outside call, so it comes last); the first match is
the reason `why(user, id)` reports (section 3.11).

**Item kind** (top bit 1, item number `n`, publish time `t_n`):

| Order | Way | Yes when | Reason code |
|---|---|---|---|
| 1 | Free | The item is marked free | 1 |
| 2 | Bought or gifted | `user` has the item's bit set | 2 |
| 3 | Pass | `user` holds a pass and: scope "forever", or scope "so far plus 12 months" and `t_n <= bought_at + 365 days`, or scope "so far" and `t_n <= bought_at` | 3 |
| 4 | Subscription | `user`'s `paid_until > now` | 4 |
| 5 | Backing | The item is marked "backers get this free" and `PlanAccess.hasAccess(user, plan + period_of(t_n))` is true, where `period_of(t_n)` is the plan's period that contains `t_n` | 5 |
| 6 | The plan's own seller or team | `user` is the plan's current `Treasury.runner()`, or one of the two signers when the runner is a Pair | 6 |

**Period kind** (top bit 0, period `p`, `start(p) = launchedAt + p * periodSeconds`):

| Order | Way | Yes when | Reason code |
|---|---|---|---|
| 1 | Subscription | `paid_until > now` and period `p` has started | 4 |
| 2 | Pass | A pass whose scope covers `p`: "forever" and `p` started; "so far plus 12 months" and `start(p) <= bought_at + 365 days` and `p` started; "so far" and `start(p) <= bought_at` | 3 |
| 3 | Backing | The plan's "backers get periods free" switch is on and `PlanAccess.hasAccess(user, id)` is true. **A plan nobody wrote anything for has the switch on**, which is today's behaviour: the contract stores the inverse (`periodBackersOff`, zero means on), so a re-sealed or new period never locks backers out | 5 |
| 4 | The plan's own seller or team | `user` is the plan's current `Treasury.runner()` or a Pair signer, and period `p` has started | 6 |

Notes that make the table exact:

- **Backers are separate from paying customers (D3).** A backer is only ever recognised through PlanAccess, so
  `checkIn`, `lookback` and `minShares` mean exactly what BACKING-HISTORY.md says. An item flagged "backers get this free" is
  treated as belonging to the period it was published in: a person seen backing in that period keeps it after they leave, and
  a new backer reads it only inside the plan's lookback. Nothing in PlanAccess changes. With the switch off, being a backer
  gives nothing for that item.
- **The creator is not a customer of their own plan.** Without the seller row, a creator who seals their own item and later
  asks a key server for it from a second device, or after losing the local key box, would be refused unless they bought their
  own post (paying the platform and operators 10% of it). The row reads the **current** runner: someone who hands the seat
  over loses this row, so a runner keeps a locked backup of the keys they care about (item backups are not designed yet, see 8.2).
- **A pass is bound to the first moment.** "So far" includes items published in the same second as the purchase (it favours the
  buyer). The count is by time, not by a counter, so one rule covers both kinds.
- **Subscription covers existing and future.** "Existing" means published or started; a period that has not started is closed
  to everyone, as in PlanAccess.
- The key servers read at the block their rule picks: the `safe` block by default, or on a fast chain the newest block that is
  a set number of seconds old (`CREABUZZ_KS_CONFIRM=delay`, [LOCK-AND-KEEPER.md](LOCK-AND-KEEPER.md) part C). So every time above
  is that block's time: a new purchase waits for the "confirming" state the servers already have; access ends a little late, never early.

### 2.3 How the key server and the desk decide

| Piece | What it does | What changes |
|---|---|---|
| Key server (`creabuzz-key-server`) | Checks the signed request, then calls `hasAccess(user, id)` on the contract the request names, at the block the configured rule picks (`safe` by default, or a block a set number of seconds old); releases its share only if every id is true | **One code change: CORS (step 0)**, so a browser may call it. The access logic is untouched. `CREABUZZ_KS_PAYWALLS` is already a list: add the new contract's address next to PlanAccess. A server serves both |
| Sealed header | Carries `namespace = keccak256(abi.encode(chainId, accessContract))` and the content id | Content sealed for the new contract gets the new namespace; old headers keep theirs. A header opens only through the contract it was sealed for |
| JS desk (`SealDesk`, `seal-unlock.ts`) | Asks servers, combines shares; never decides access | One small change: it knows a **list** of access contracts and uses the one whose namespace equals the header's (today `SealNetwork.access` is a single address) |
| App buy button | Reads `why(user, id)` and the price to draw "Buy" or "You own this" | New reads only; the answer to release a key is still the servers'. If the app and the servers disagree, the servers win |
| Creator's sealing | Seals the item key for `itemContentId(plan, n)` to the servers under the new namespace | New helper `itemContentId`; `planContentId` is unchanged |

### 2.4 Do existing ids keep working?

**Yes. Migration needed: none for anything that exists.**

| Existing thing | After this design | Why |
|---|---|---|
| `PlanAccess.sol`, its 38 tests, its deploy script | Untouched | The new contract only reads PlanAccess |
| Key server and its tests | One change: CORS (step 0), a new dependency that must pass `deny.toml`. The access logic and its existing tests are untouched; config adds one address | Same 36-byte id, same `hasAccess(address,bytes)` selector |
| Sealed headers made so far | Still open through PlanAccess | Their namespace names PlanAccess, which stays in `CREABUZZ_KS_PAYWALLS` |
| Sealed lives (LIVE-VIDEO.md step 4) | Unchanged | They use period-kind ids and the same period keys |
| `test-fixtures/seal-vectors.json`, `plan-access-periods.json` | Unchanged and still read by the same tests | No byte of the id logic they pin moves |
| Video lists with `scope: "period"` | Parse byte for byte as before | The access block's `scope` is already reserved for new values; old players refuse the new one whole |

**What a creator does to sell something that already exists:** an old period's content is sealed under PlanAccess, which has
no knowledge of sales. To let subscribers or pass holders open it, the creator **seals the same period key again under the
new contract** (one header per period, about 20 ms in a browser; see "Sealing: two routes, measured" in SEAL-SPIKE.md) and publishes that header
beside the old one. The content bytes are not touched. Without this step, old period content stays backers-only.

### 2.5 The guards that keep the rule safe

- The reserved bit is read in **one** place on chain (the new contract) and **one** place in code (`access-ids.ts`).
- The creator's sealing refuses a period-kind block whose number has the top bit; the desk refuses to ask for one. (The core
  validator `isPeriod` still accepts up to 4,294,967,295 so old files parse; a test pins both facts. Tests that use such
  numbers today, `seal-ibe.test.mjs` "period 4294967295" and `PlanAccess.t.sol` "period `type(uint32).max` has not started",
  are about arithmetic and about PlanAccess, and are not affected.)
- A differential fuzz test: for any user and any period-kind id, **on plans with no terms written** and with no sale on the
  plan, the new contract's answer equals PlanAccess's. A second test: a backer opens a period id on a fresh plan with no
  `setPeriodBackersFree` call (this is the test that fails if the switch is stored as "on" instead of the inverse).

---

## 3. The sales contract

### 3.1 Where it lives, and why

New contract **`AccessSales`** in `contracts/seal/src/AccessSales.sol`, in the Foundry project that already builds the real pot
from `../pot/src` for its tests, with the same compiler (0.8.37, Cancun, via IR) and the same remappings.

| Place | Verdict | Reason |
|---|---|---|
| `contracts/pot` | No | Hard rule: the money contracts and their tests (Parts size limit, gas pins) are not touched |
| Inside `PlanAccess` | No | PlanAccess has no owner, no upgrade and moves no money on purpose (its header says so). Money and a platform owner do not belong in the contract the key servers trust for backing |
| `contracts/stake` | No | That project is the storage operators' network |
| New Foundry project | No | It would copy the pot remappings and the deploy fixture for nothing |
| `contracts/seal` | **Yes** | Same project as PlanAccess, same fixtures, same test pot |

One contract, not two. A separate read-only router was considered (key servers read the router, the router reads the sales
state). It is rejected: the seal namespace binds the access contract's address, so a router that never changes would still
need the sales contract behind it to change on an upgrade, which means two addresses to keep in step. Instead the contract is
the paywall and an upgrade is a new paywall (section 3.10). **Size, measured (it was the early risk):** the built
contract is 1,702 lines and 23,720 bytes of runtime code, 856 under the 24,576-byte limit (the count the design started from, 700
to 900 lines, was too low; the limit was still met). A test pins the size and the gas, so a change that outgrows it fails. If a
later change does not fit, move the owner functions (split, sinks, pause) into a library, not into a second paywall.

### 3.2 Money: which dollar, which prices

- **Currency.** The one dollar the pot already uses: `Launcher.platform().quote` read **once at deployment** and stored. A
  plan whose Treasury has a different `quote` is refused (`WrongDollar`), so every balance in the contract is one token.
  On the test network that is the play dollar (6 decimals). All amounts below are in its smallest unit (1,000,000 = one
  dollar). A real stablecoin is not chosen.
- **Prices are set per plan** by its seller (3.8), as whole numbers in dollars with 6 decimals:

| Price | Meaning | Zero means | Bounds |
|---|---|---|---|
| Item price | One post | Not sold alone (still reachable by pass, subscription, backing, or free) | 0, or 0.10 to 1,000,000 dollars |
| Pass price, three scopes | One-time, per scope | That scope is not offered | Same |
| Subscription price | Per 30 days | No subscription offered | Same |

The 0.10 floor (`MIN_PRICE`) keeps every part of the split above zero for any price and is a contract constant; it is a
number the owner may change before launch.

### 3.3 The fee split, and who gets the dust

**Defaults (parameters the owner can change; hard caps in the contract). Launch values:** key and storage parts 0 (creator
side 95%), because no sink exists for them yet (section 5). The contract refuses a split with a non-zero key or storage part
while that part's sink is unset (`NoSink`), at deployment and in `applySplit`, so nothing can be held that nobody can claim.
The table is the target once the sinks exist; the owner raises the parts with the 14-day notice.

| Part | Default (basis points of the price) | Per 4.00 post | Hard cap |
|---|---|---|---|
| Creator side (to the pot unless an address is chosen, 3.9) | 9,000 (90%), the remainder | 3.60 | Not less than 80% |
| Creaton (platform) | 500 (5%) | 0.20 | 10% |
| Key keepers (operators of the key servers) | 200 (2%) | 0.08 | 10% |
| Storage keepers (operators of storage) | 300 (3%) | 0.12 | 10% |
| Total taken | 1,000 (10%) | 0.40 | 20% |

Why these: 2% for key keepers is the share STORAGE-PRIVATE-AND-PAY.md 7.13 already recommends; 5% equals the pot's own
ceiling on its join fee; storage keepers' 3% is a new number with no earlier reference (an assumption: it should cover the
storing of the sealed bytes of posts that earn money). 10% in all sits near what creator platforms charge. **All four are
defaults, not decisions.**

**Mechanics.** `platform = price * platformBps / 10,000`, `key = price * keyBps / 10,000`, `storage = price * storageBps /
10,000`, each rounded **down**. The creator gets `price - platform - key - storage`. So the parts always add up to the price
exactly, and **the creator gets the dust**, at most 3 smallest units (0.000003 dollar). The sum alone does not prove who
gets the dust (dust given to the platform also sums to the price), so the guard is a **vector table** that both Solidity
and `access-split.ts` read (`access-split.json`), checked with the target split:

| Price (smallest units) | Platform | Key | Storage | Creator (price minus the three) | What a wrong version shows |
|---|---|---|---|---|---|
| 100,000 (the minimum) | 5,000 | 2,000 | 3,000 | 90,000 | None: no dust |
| 100,001 | 5,000 | 2,000 | 3,000 | 90,001 | Dust to the platform gives 5,001 and 90,000 |
| 4,000,000 | 200,000 | 80,000 | 120,000 | 3,600,000 | None: no dust |
| 4,000,001 | 200,000 | 80,000 | 120,000 | 3,600,001 | Dust to the platform gives 200,001 and 3,600,000 |
| 1,000,000,000,000 (the maximum) | 50,000,000,000 | 20,000,000,000 | 30,000,000,000 | 900,000,000,000 | None: pins the top of the range on both sides |

**Shown before paying, and fixed when paying.** The buyer's call carries two ceilings it signed: `maxPrice` and `maxCutBps`
(the most the three non-creator parts may add up to). If the price or the split moved up after the buyer saw it, the call
reverts and nothing is taken. The owner can change the split only with 14 days' notice (3.8), and never for a sale already made.

### 3.4 Items, and how a pass covers future items

An item is a post that is for sale. Items are **numbered by the contract in order, per plan** (0, 1, 2, ...), and the creator
publishes each one on chain: price, flags (free, backers get this free, not for sale) and the block's time are stored in one
slot. This list is what a pass reads.

| | A. On-chain item list (chosen) | B. Creator-signed item list |
|---|---|---|
| Time of publication | The chain's block time: cannot be backdated | The creator's claim: can be backdated or forward-dated |
| What the key server can read | Everything, from one `eth_call` | Nothing: `hasAccess(address, bytes)` takes no proof, so the signature would have to be posted on chain first anyway |
| Cost | One transaction per post, about 89,000 gas for the first post of a plan and 72,000 for each next one (measured, 3.12, inside the call: add about 15,000 for a transaction); a batch of 10 is about 310,000 | No transaction, but the posting step above makes it the same or more |
| Offline creator | Needs a wallet confirm to publish | Can sign offline |
| Pass buyer's protection | The chain shows the list and the times; "so far" is exactly the items there | The creator decides what "so far" meant after the fact |

**Chosen: A.** To make it one transaction per post and to make sure nothing is sold without a key, the order is: the creator
**seals first** (with the number they expect next), uploads the header, **then** publishes with that expected number; if the
number is not what the chain would assign, the call reverts (`WrongNumber`) and the creator seals again. The buyer's app
shows "Buy" only when it can find the header.

**Honest limits of "so far".** It means "published on chain by the time you bought". A creator could hold posts back, sell a
pass, then publish them. The buy screen shows how many posts the pass covers right now and the date, and a pass of the
"forever" kind has no such gap. A creator who games it is visible on chain (publish times) and the usual remedies are social.

**Passes.** A pass is a record per (plan, buyer) with the time it was bought for each scope (three times in one slot). Prices of
passes already bought never change. **Buying a scope again** (to cover newer posts) is allowed only when it would cover at
least one published post the person's pass does not already cover; otherwise it reverts `AlreadyOwned` and nothing is taken.
The contract knows this by time: it reads the publish time of the newest item.

| Scope | Buying it again is allowed when | Otherwise |
|---|---|---|
| Everything so far | The newest item was published after the stored time | `AlreadyOwned` |
| So far plus the next 12 months | The newest item was published after the stored time plus 365 days (the old window has ended and there is something new beyond it) | `AlreadyOwned` |
| Everything forever | Never; once only | `AlreadyOwned` |

A holder of "forever" cannot buy any other scope or any single post (`AlreadyOwned`). A test covers both outcomes for each
scope (allowed after a new item, refused before one).

### 3.5 Gifts

Every buy function takes `to`. The **payer** pays and is recorded in the event; **`to`** gets the access. There is no function
that moves access from an address to another, so a gift cannot be taken back and a recipient cannot resell. Rules:

| Case | What happens |
|---|---|
| Gift of a post or pass to `to` | Payer pays the price; `to` gets the bit or the pass time |
| Recipient already has the post **for good**: it is free, or they bought it, or a pass covers it | Reverts `AlreadyOwned`; nothing is taken. This also stops a buyer paying 4.00 for a post that anyone may open, including one that was switched to free after the buyer's screen was drawn |
| Recipient has only a subscription, or only backing | The buy goes through: a purchase is permanent, a subscription and backing are not |
| Buying a pass again | Only when it would cover something new (3.4); otherwise `AlreadyOwned` |
| Gift of subscription months | `giftMonths(plan, to, months, maxPricePerMonth, maxCutBps)` pays `months` times the price now; `maxPricePerMonth` is checked against the **per-month** price (so a ceiling of 8.00 protects a 6-month gift priced 48.00); `to`'s paid-until moves forward by `months * 30 days` from the later of now and their current end; it never changes whether `to` renews, and it never moves paid-until back. The new end may not be more than 365 days ahead (`TooFarAhead`). Months already paid are never repriced by a later rise |
| Gift to the zero address | Reverts |
| Gift to a mistyped address | Lost. The app shows the person's name and short address and says it cannot be undone |
| Gift to a contract that cannot sign (a pot's Treasury, a Pair, a Safe without ERC-1271 support, a token, `AccessSales` itself) | Lost for good: access is by address and the key server needs a signature from `to`. The app asks the chain whether `to` has code and, if so, whether it answers the signature check; if it does not answer, the gift dialog warns and asks the payer to pick another address. The contract does not block it (it cannot tell reliably) |
| Front-run: the recipient buys it first | The gift reverts `AlreadyOwned`; the payer loses nothing but the failed transaction's fee |

### 3.6 Subscriptions

**Terms.** A subscription is **30 days** at a fixed price. It is paid by a wallet allowance: the subscriber approves the
contract to take up to some amount of the dollar, and each month one pull of **at most the price they agreed to** happens.

| Step | Rule |
|---|---|
| Subscribe | `subscribe(plan, maxPrice, maxCutBps)`: pulls one price; `base = later of (paid_until, now)`; **new `paid_until = base + 30 days`**; renewal on; remembers `maxPrice`. Allowed at any time: first sign-up, after a cancel, after a lapse, after a gift, or inside the renewal window (there is no `AlreadyActive`). It **never shortens** access. If the new end would be more than 365 days ahead it reverts `TooFarAhead` |
| Renew | `renew(plan, subscriber)`, **callable by anyone**, only inside a window from **3 days before** `paid_until` to **7 days after** it (the late edge moves later after a pause, 3.9); only while renewal is on; pulls the current price (never above the subscriber's `maxPrice`, never above the allowance); new end = later of (`paid_until`, now) + 30 days |
| Early window | A caller before the window gets `TooEarly`; so nobody can pull more than one price per cycle or move a date years ahead |
| Cancel | `cancel(plan)`: renewal off. Access stays to `paid_until` (D2). No refund |
| Resume (no payment) | `resume(plan, maxPrice)`: turns renewal back on **without paying**, while `paid_until > now`; the first pull happens in the normal renewal window. This is "Keep my subscription" for someone who cancelled by mistake, or a person whose months were gifted and who now wants renewal. Reverts `AlreadyRenewing` if it is already on, `NoSubscription` if there is no record, and `TooLate` if access has already ended (then `subscribe`) |
| After the end | Once `paid_until` has passed, `subscribe` starts a fresh 30 days from now |

**Timeline (day numbers, price 8.00):**

| Day | Event | Access ends |
|---|---|---|
| 0 | Subscribes, pays 8.00 | Day 30 |
| 27 | Renew window opens | Day 30 |
| 28 | The app (or any keeper) renews, pays 8.00 | Day 60 |
| 40 | The person cancels | Day 60 (kept; no refund) |
| (alt) 41 | The person taps "Keep my subscription" (`resume`), no payment | Day 60; the next pull is in the window from day 57 |
| (alt) 41 | The person instead calls `subscribe` (pays another 8.00) | Day 90 (60 + 30), **not** day 71: prepaid days are never lost |
| (alt) 20 | Ben gifted Ana 6 months on day 0 (she had paid to day 30, so she is paid to day 210); on day 20 Ana subscribes | Day 240 (210 + 30), never day 50 |
| 60 | Nothing renews | Access ends |
| (alt) 60 | Allowance used up, so the pull fails; the person tops up on day 63 and any caller renews | Day 93 (the days 60 to 63 are not paid for and have no access) |
| (alt) 68 | Still not renewed after the 7 days | Ended; must subscribe again |

**Grace period decision: none for access, 7 days for renewing.** Access ends exactly at `paid_until` (the read block's
clock makes it late by the rule's wait: a minute or two on the `safe` block, about the delay in delay mode). The 7 days exist so that a keeper that was down can still renew, and the
late renewal starts from the day it happens, so the person is never charged for days they could not watch. (After a
pause by the platform the late edge is later still, 3.9, so a pause never ends subscriptions by itself.) The alternative
(3 days of free access after the end) was rejected: it makes the creator carry unpaid access and it hides a failed renewal
from the person.

**Races and griefing.**

| Case | Result |
|---|---|
| A stranger calls `renew` early in the window | Harmless: it is a pull the person already agreed to, at most once per cycle |
| A stranger calls `renew` right after the person cancelled in the same block | Order decides. If the renew lands first, the person pays one month (D2: no refunds) and still has `cancel` to stop the next. The app says "cancel before day 27" |
| Price rises above the person's `maxPrice` | Renewal reverts `PriceAboveMax`; the subscription ends at `paid_until`; the app asks "price is now X; keep subscribing?" and sets a new `maxPrice` |
| The person revokes the allowance or runs out of dollars | Renewal reverts with `AllowanceTooLow` or `BalanceTooLow` (the contract checks first, so the error is readable); access ends at `paid_until` |
| A keeper is slow | The person is not charged for the gap (new end counts from the renewal day) |
| A griefing contract as payer | The pull is `transferFrom` from the subscriber's own address; nobody else's money can be pulled |
| Prepaid months (gift) in the middle of a cycle | Added to `paid_until`; the next renewal window moves with it |
| The first renewal after signing up | Succeeds: the app approves `maxPrice` times 12 (the next year at the agreed price), not one price. Step 5 has a test for it. See 4.2 |

**Price changes** are set by the creator, by one exact rule (storage: `subPrice`, `subPending`, `subPendingAt`):

| The creator sets a new price | What happens |
|---|---|
| Above the effective price (the price in force now) | `subPending` = the new price and `subPendingAt = now + 14 days`, **always reset**, even if a rise is already pending. So a rise to 10 proposed on day 0 (due day 14) and a rise to 100 on day 13 gives 100 due on day 27 and 10 never applies |
| At or below the effective price | The price becomes the new price at once and **any pending rise is cleared**. So a fall while a rise is pending cancels the rise |
| A pending rise whose time has come (`pendingAt <= now`, inclusive) | It is the effective price from that second, for new sign-ups and renewals alike; a renewal in that exact second pays the new price, one second before pays the old |

Each subscriber's `maxPrice` is a second guard: it defaults to the price they saw when signing up (the app never defaults it
to "unlimited"), so a rise never charges more than they agreed to without them tapping once. Months already paid are never
repriced, and `giftMonths` pays all its months at the effective price of that second. Tests: rise then rise, rise then fall,
and a rise due exactly at the second of a renewal.

**How access end is computed.** One number per subscriber: `paid_until`. Every pay-out (sign-up, renew, gift) moves it
forward; nothing moves it back (`subscribe`, `renew` and `giftMonths` each use the later of `paid_until` and now as the
base, never `now` alone). `cancel` and `resume` do not touch it. The access test is `paid_until > block.timestamp`. Tests:
gift then subscribe; cancel then subscribe on day 41 (the end is day 90, not 71); subscribe inside the renewal window.

### 3.7 How it composes with check-in and lookback

- Posts and periods keep their backer rule in PlanAccess. `checkIn(plan, people)` is still how a backer who might leave
  keeps a period, and `lookback` is still how a new backer reads earlier periods. The sales contract only **asks** PlanAccess.
- "Backers get this free" is a switch **per item** and one switch **per plan for periods**. Off means a backer is treated like
  anyone: they need a purchase, a pass or a subscription. The period switch is stored as its inverse (`periodBackersOff`,
  zero means on), so a plan nobody has written terms for has backers **on**, and `setPeriodBackersFree(plan, true)` writes
  `false`. The item switch is set when the post is published; the app pre-selects it on (today's behaviour) and the creator
  can switch it off.
- A backer can still **buy** an item flagged for backers: backing is not for good (a person may leave), so it does not count
  as owning (3.5).
- A person who both backs and has bought is covered by whichever row matches first; nothing is charged twice and nothing
  conflicts.
- The Money card's "Keep my access" line (`KeepAccess.tsx`) still writes the backer down. Its words do not change.

### 3.8 Who may change what, and when

| What | Who | When it applies | Limit |
|---|---|---|---|
| Item price, flags | Seller | At once; a buyer is protected by `maxPrice`. For a Pair-run plan only the safe direction is at once (below) | Bounds in 3.2; cannot remove access already bought |
| Pass prices | Seller | At once (a Pair signer: safe direction only) | Same |
| Subscription price | Seller | Rise: after 14 days; fall: at once | Same bounds |
| "Backers get periods free" switch | Seller | At once (it can be switched back) | None |
| Where the creator's money goes | Runner (not a Pair signer) | After 7 days' notice | Only the project's pot or one address; a Pair-run project can use the pot only. The address counts only while the runner who set it, in the same seat, is still the runner (below) |
| Split (creator / platform / key / storage) | Owner (the platform's own key) | After 14 days' notice; only for later sales | Caps in 3.3 |
| Where the operators' parts are sent | Owner | After 14 days' notice | Must be a contract; until set, those funds just stay (5) |
| Pause new sales and renewals | Owner | At once | Never blocks `hasAccess`, `claim`, `sweep`, cancel, or any price change |
| Who is the owner | Owner, in two steps | Second step accepted by the new owner | |

**The seller** is the plan's `Treasury.runner()`. If the runner is a **Pair** (two signers; the Launcher can verify its
address from the two signers), a Pair can only call the Treasury or the Launcher, so it could not call this contract at
all; the same limit stops a Pair-run project from calling `PlanAccess.setTerms` today (a finding, section 8.3). To let a
Pair-run project sell, either signer may act as the seller, but **one signer cannot do anything that cannot be undone**,
because sold passes and bought items can never be revoked and the Pair's rule is that anything that moves money or changes
a rule needs both:

| What one Pair signer asks for | What happens |
|---|---|
| Raise a price, mark an item not for sale, switch a pass scope or the subscription off | At once (the safe direction) |
| Lower a price, mark an item `free`, offer a new pass scope or the subscription | Queued; takes effect after `PRICE_NOTICE` (14 days). **Either signer can cancel** a queued change (`cancelPending`) in that time, so the other signer can react |
| Change the payout address | Not allowed: the pot only |

The scenario this stops: in a dispute, signer B sets the "forever" pass to 0.10 and buys it from many addresses, or flags
every item free; with the delay, signer A cancels it in time. Cost: more storage and tests in step 6, and a Pair-run
project cannot cut a price quickly. Decision O2 asks the owner, with the other options.

**The payout address belongs to the runner who set it.** `payout[plan]` records who set it (`setBy`) and which runner seat
that was (`setSeat`, the Treasury's `agentEpoch()` at that moment). `claim` sends the money to the address only while
`setBy == Treasury.runner()` and `setSeat == Treasury.agentEpoch()`; otherwise it pays into the pot, as if no address were
set. So after `handOver` and `takeSeat`, everything already accrued and every later sale goes to the pot until the new runner
proposes and applies an address (7 days). It cannot be revived by the old runner getting the seat back, because the seat
count has moved on. Test: set an address, `handOver`, `takeSeat`, `claim`: the money goes to the pot.

### 3.9 Reentrancy, pausing, claiming

- **The buy path takes money in and pays nobody out.** One `transferFrom` from the payer, measured by balance before and
  after (it must match the price exactly or the call reverts `TokenMisbehaved`), then the four parts are **accrued** in
  contract storage. No push to the creator or the operators happens in a buy, so a recipient that reverts cannot block a sale.
- All state-changing functions use one transient reentrancy lock (the pot's `Pair` uses a transient flag the same way;
  Cancun is already the compiler setting). State is written before any external call except the one token pull that must
  come first.
- **Claiming is separate:** `claim(plan)` (anyone; the renewal keeper calls it once `owed` is at least 1 dollar, and the app
  calls it when the creator opens the Earnings card) pays the plan's accrued creator share, either into the project's pot
  with `Treasury.addRevenue(amount)` (the pot enforces at least 1 dollar, at most `MAX_REVENUE`, and refuses a pot with no
  holders) or to the address the creator chose, if it still counts (3.8). **Money added to the pot belongs to the pot's
  holders pro rata; the team reaches it only through the daily allowance** (Treasury header), so "the creator side" is not
  the creator's cash unless an address is chosen. Owed is set to zero **before** the call; a revert restores everything.
  `sweep(bucket)` (anyone) sends the platform, key keepers' or storage keepers' accrual to its sink.
- **Pause** stops buying, subscribing, renewing, gifting and publishing, and nothing else. A paused contract still answers
  `hasAccess`, so what people paid for keeps opening. **A pause never ends subscriptions by itself:** the contract stores the
  time of the last unpause, and the late edge of the renewal window is the later of `paid_until + 7 days` and
  `unpausedAt + 7 days`. So after a 10-day pause across a subscriber's window they can still renew (and are charged only from
  the renewal day, as always). Test: pause 10 days across a window, unpause, renew succeeds. What a long pause does stop is new
  revenue, and access ends at `paid_until` for people whose month ran out during it.
- Invariant: the contract's dollar balance is at least the sum of everything owed.

### 3.10 Upgrade path

None in place: no proxy, no admin power over access or balances. A new version is a new contract with a new address and so
a new seal namespace: key servers list both addresses; creators seal **new** content under the new one; old content stays open
through the old one forever. Version 2 may be deployed with an immutable `legacy` address and answer yes when `legacy`
says yes for the same id, so a creator who re-seals an old item under version 2 does not lose its buyers. Item numbers are
stable across versions only if version 2 starts each plan's counter at the old count; that rule is **not specified here**.

### 3.11 The interface in short

(The full signatures and storage layout are in the Technical details at the end.)

| Group | Functions | Who |
|---|---|---|
| Read: the rule | `hasAccess(user, id)`, `why(user, id)` (a reason code), `sealNamespace()`, `itemId(plan, n)` | Anyone, key servers |
| Read: sales | `itemOf`, `itemCount`, `owns`, `passOf`, `subscriptionOf`, `effectivePrice`, `renewable`, `payoutOf`, `splitOf(price)`, `currentSplit`, `termsOf` | Anyone, the app |
| Seller | `publishItem`, `publishItems`, `setItem`, `setPassPrices`, `setSubscription`, `setPeriodBackersFree`, `cancelPending`, `proposePayout`, `applyPayout` | Plan's runner (a Pair signer for prices, with the limits in 3.8; payout: the runner only) |
| Buyer | `buyItem`, `buyPass`, `subscribe`, `resume`, `giftMonths`, `setMaxPrice`, `cancel` | Anyone |
| Anyone | `renew`, `claim`, `sweep`, `applyQueued` (a Pair signer's queued change, once its 14 days have run out) | Keepers, the app |
| Owner | `proposeSplit`, `applySplit`, `proposeSink`, `applySink`, `pause`, `unpause`, `transferOwner`, `acceptOwner` | Platform key |

The full list of events and errors is in the Technical details (sections E and K). Buys index the **recipient**, so a
library is one filtered read, and the app and keepers need no database.

### 3.12 Gas: measured (step 7)

**These numbers are measured** by `contracts/seal/test/AccessSalesGas.t.sol` (56 tests, one per row below), and each is also
a **pin**: the test fails when the call costs more than its measured number plus 5%. They replace the estimates this
section held before step 7. How they were taken, so they can be repeated:

- **The call, cold.** Forge builds the world in `setUp` (the real pot with six plans, 304 items on the busy one, a pass, a
  subscriber, a backer, a waiting payout address, a Pair with a change in its queue) and commits it. Each test then makes
  **one** call as its first action, so every account and slot it touches is cold, as in a transaction of its own. (`vm.cool`
  was tried and rejected: it leaves the account warm and reads about 4,000 low.) The figure is `gasleft()` around the call.
- **The dollar is `PlayDollar`**, the token of the test network (an ordinary ERC-20). The mock used by the other tests reads
  about eight more slots on every transfer (from reading it: eight cold reads, about 17,000 gas), so it is not used here. A real dollar (a proxy with a
  block list) will add a few thousand to each pull and push; that is **not measured**.
- **Compiler:** solc 0.8.37, 200 optimizer runs, `via_ir`, `cancun`, `bytecode_hash = "none"`, as in `foundry.toml`.
- **A transaction costs the figure plus 14,000 to 18,000** (the 21,000 base and the calldata, less about 5,000 the test pays
  and a transaction does not). Seen on a local anvil with the deploy script, on a fresh contract: `publishItem` (first) 103,637
  (figure 88,889), `setPassPrices` 78,696, `setSubscription` 79,698, first sale of the contract by `buyItem` 175,517 (figure
  157,477), `buyPass` 126,068, `subscribe` 136,780, `renew` on day 27 95,157, `claim` into the pot 252,965 (the first on a pot)
  and 172,079 (the second; the test's busy-pot figure below is 212,288), `cancel` 30,809 (figure 16,434), `resume` 32,246, `pause` 28,066 (figure
  12,082), `unpause` 27,486. `forge test --gas-report` prints the same per-transaction kind of number (its maximum for
  `publishItem` is 103,637, the anvil receipt), but it runs every call as its own transaction, which the pins are not
  written for: under `--gas-report` and `--isolate` every gas test skips itself and is reported as skipped, never as passed.
- **The ceiling is the pin.** To change one on purpose, write the new measured number in the test and in this table in the
  same change; a **new state-changing function has no pin until someone writes one**, and `test_everyFunctionThatChangesStateHasAPin`
  fails until they do.

| Call | Measured gas | Ceiling (+5%) | Where it goes (read from the code, not profiled) |
|---|---|---|---|
| Deploy the contract | 4,864,966 | 5,108,214 | One-time. 23,720 bytes of the 24,576 allowed; each byte costs 200 to store |
| **Seller** | | | |
| `publishItem`, first on a plan | 88,889 | 93,333 | Runner check (project read, `runner()`), new item slot, new counter slot |
| `publishItem`, next | 71,789 | 75,378 | Runner check, new item slot, counter update |
| `publishItems` (10) | 310,346 | 325,863 | Ten new item slots, one counter write |
| `setItem`, by the runner | 49,790 | 52,279 | Runner check, one slot update, event |
| `setPeriodBackersFree` | 61,661 | 64,744 | Runner check, the switch written from zero |
| `setPassPrices`, by the runner | 46,840 | 49,182 | Runner check, three prices in one slot |
| `setSubscription`, price at or below the one in force | 48,150 | 50,557 | Runner check, terms slot |
| `setSubscription`, a rise (waits 14 days) | 48,239 | 50,650 | As above, the pending price and its date |
| `proposePayout` | 115,378 | 121,146 | Runner check, `Treasury.agentEpoch()`, four fields written from zero |
| `applyPayout` | 110,128 | 115,634 | Runner check, `agentEpoch()`, payout slot written, proposal cleared |
| **A Pair's signer** | | | |
| `setItem`, raises a price (at once) | 64,939 | 68,185 | Signer check (`isPair`, `first()`, `second()`), then as the runner's |
| `setItem`, lowers a price (queued) | 91,744 | 96,331 | Signer check, the queue slot written from zero (the queue slot) |
| `setPassPrices`, a cut (queued) | 112,292 | 117,906 | Queue slot, plus the safe axes written at once |
| `setSubscription`, a cut (queued) | 89,488 | 93,962 | Signer check, queue slot |
| `cancelPending` | 61,360 | 64,428 | Signer check, queue slot cleared |
| `applyQueued` (an item) | 54,581 | 57,310 | Seat check (`agentEpoch()`), queue cleared, item written |
| **Owner** | | | |
| `proposeSplit`, the first | 34,800 | 36,540 | The waiting split written from zero |
| `proposeSplit`, replacing one that waits | 17,700 | 18,585 | The same slot rewritten |
| `applySplit` | 20,983 | 22,032 | Split slot, waiting split cleared |
| `proposeSink` | 39,848 | 41,840 | Contract-code check, sink and date written from zero |
| `applySink` | 42,957 | 45,104 | Sink written, proposal cleared |
| `transferOwner`, the first offer | 33,582 | 35,261 | One slot from zero |
| `acceptOwner` | 18,819 | 19,759 | Owner written, offer cleared |
| `pause` | 12,082 | 12,686 | One slot flipped |
| `unpause` | 11,502 | 12,077 | One slot flipped, time noted |
| **Buyer** | | | |
| `buyItem`, the first sale a deployed contract ever makes | 157,477 | 165,350 | Once per deployment: the contract's own dollar balance and the platform bucket start from zero |
| `buyItem`, the first sale ever of a plan | 123,277 | 129,440 | `owed` written from zero, new bitmap slot |
| `buyItem`, a new buyer on a plan that has sold | 106,139 | 111,445 | Token pull, new bitmap slot, accrual, project read, balance and allowance reads |
| `buyItem`, a gift to someone new | 108,139 | 113,545 | The same (the payer is not the recipient) |
| `buyItem`, a later one in the same 256-item word | 89,039 | 93,490 | The bitmap slot rewritten, not created |
| `buyPass`, the first sale ever of a plan | 125,104 | 131,359 | New pass slot, `owed` from zero |
| `buyPass`, a new buyer on a plan that has sold | 108,004 | 113,404 | New pass slot |
| `buyPass`, a second pass for a holder | 86,174 | 90,482 | The pass slot rewritten |
| `subscribe`, the first sale ever of a plan | 119,006 | 124,956 | New subscription slot, `owed` from zero |
| `subscribe`, a new subscriber on a plan that has sold | 101,906 | 107,001 | New subscription slot |
| `subscribe`, a month more for a subscriber | 84,793 | 89,032 | The subscription slot rewritten |
| `renew` (by anyone) | 62,355 | 65,472 | Window check, token pull, accrual, slot rewritten |
| `giftMonths`, to someone new | 106,052 | 111,354 | As `subscribe` for a new subscriber |
| `resume` | 17,749 | 18,636 | One slot |
| `setMaxPrice` | 16,298 | 17,112 | One slot |
| `cancel` | 16,434 | 17,255 | One slot |
| **Anyone: money out** | | | |
| `claim`, into the pot | 212,288 | 222,902 | `Treasury.addRevenue` is most of it |
| `claim`, to the runner's address | 92,244 | 96,856 | One token transfer, payout check |
| `sweep` | 51,093 | 53,647 | One token transfer, bucket cleared |
| **Reads (an `eth_call`, nobody pays)** | | | |
| `hasAccess`, a free item | 38,863 | 40,806 | Every path first reads the project (six words) and `quote()`, then the item count and the item |
| `hasAccess`, a bought item | 41,247 | 43,309 | Plus the bitmap word |
| `hasAccess`, an item through a pass | 44,000 | 46,200 | Plus the pass slot |
| `hasAccess`, an item through a subscription | 46,271 | 48,584 | Plus the subscription slot |
| `hasAccess`, an item through backing | 56,613 | 59,443 | Plus the `PlanAccess` call (it reads the plan and `Shares.balanceOf` itself) |
| `hasAccess`, an item for the plan's runner | 50,312 | 52,827 | Every row asked first, then the runner read |
| `hasAccess`, an item for a stranger (every row) | 53,948 | 56,645 | The most a plain item costs to refuse |
| `hasAccess`, a backers item for a stranger | 74,922 | 78,668 | The most any item costs to refuse |
| `hasAccess`, a period through backing | 51,966 | 54,564 | `PlanAccess` called with the id as it came |
| `hasAccess`, a period for a stranger (every row) | 70,276 | 73,789 | The most any call costs to refuse |
| `renewable` | 27,287 | 28,651 | What a keeper reads before calling `renew` |

Things the estimates of the first version of this section got wrong, so the next reader does not rely on them: `hasAccess` is
**38,863 at its cheapest, not "at least 26,000"** (the project read alone is about 15,000 cold, and the call into the
Launcher and the item reads come on top); a buy is **106,139 to 123,277, below the estimate of 140,000 to 170,000**, because
the estimate assumed a 30,000 to 50,000 token pull and the test network's dollar costs 22,293 for one pull (measured, cold); and the batch of ten is
**310,346**, in line with the estimate. The most any `hasAccess` costs is the refusal of a period for a stranger (70,276),
which is a free `eth_call` for the key server, never a transaction a person signs.

---

## 4. The web

Scope: the web app (`web/`) and `packages/creaton-core`. The phone-first `app/` is out of scope. All words follow the copy
standard: plain words, no protocol names in the main text, errors that say what happened and what to do next, and the
product name from the brand constant.

### 4.1 Creator: prices

A new **Selling** card on the project page for the runner, beside "Let people back this" (`OpenToBackersCard.tsx`), which
already owns "private posts" settings. It shows, and each row opens one small dialog (the shared pot dialog, one wallet
confirm):

| Row | What the creator sees | Words |
|---|---|---|
| Per post | Price field when posting (extends `PrivateChoice.tsx`): "Price", "Free", and the switch "Backers watch free" | "Viewers pay this once and keep the right to open it. Keeping the video online is up to you and your storage." |
| Edit a post | Opens a published post's price and its switches: "Free", "Not for sale", "Backers watch free" (the contract's `setItem`). A lower price or "Free" takes effect at once (a Pair-run project waits 14 days, 3.8); what people already bought stays theirs | "Changing the price does not change what people already paid." |
| Earnings | What is owed to you now, where it goes (the pot or your address) and a button "Send now" (`claim`). The button says why it cannot yet: under 1.00 the pot cannot take it; with no backers the pot cannot take it | "Sales add up here. The project's pot takes at least 1.00 at a time." |
| Sell older posts | Lists posts made before selling started and offers "Sell this post" for each: it seals the old period's key again under the new rules (2.4) and publishes the new header. One wallet confirm per period | "Older posts stay for backers only until you do this." |
| Passes | Three rows, each off or a price, with the one-line meaning | "Everything so far", "Everything so far and the next 12 months", "Everything, forever" |
| Subscription | One monthly price, off by default | "Viewers pay this every 30 days and can watch every post while it is paid." |
| Backers | One switch for the monthly private posts (default on) | "People who back this project watch the monthly private posts free." |
| Where sales money goes | The pot (default) or an address, with the date any change takes effect | "Changes take 7 days." |

Under every price a live table shows where the money goes, never a bare "you keep": at launch "Of 4.00: 3.80 goes to your
project's pot (backers share in it; you take a small daily allowance) and 0.20 to Creaton", or "3.80 goes to your address"
when an address is chosen. The card states in one line that money paid into the pot belongs to the project's backers
pro rata. A subscription price rise shows "Takes effect on 5 Feb." and is announced in the app: every subscriber sees a
banner when they open it (4.3), and the Selling card offers to draft a post about it. There is no push channel, and because
each subscriber's cap is the price they saw, **a subscriber who does not open the app within the 14 days will not be renewed
at the higher price**; their access ends at `paid_until`. The card says so. Publishing a post is the existing posting flow
plus one wallet confirm (section 3.4: seal, upload header, publish).

### 4.2 Viewer: the buy flow

One button on the locked note and on the post card ("Buy for 4.00"). It opens a sheet:

| Step | What is on screen |
|---|---|
| 1. Choose | The post's price; below it, "Or get a pass" and "Or subscribe for 8.00 a month", each only if the creator offers it |
| 2. See the split | A table with one line per part that is actually paid: at launch "You pay 4.00. The creator's project gets 3.80 (into its pot). Creaton gets 0.20." Once the key and storage networks exist and their parts are set: "People who keep the keys safe get 0.08. People who store the video get 0.12." A part with no sink is never shown as paid. A line below: "You keep the right to open this. Creaton cannot make the creator keep the video online." |
| 3. Confirm | One button "Pay 4.00" (a post or a pass: the approval is for exactly that amount). **For a subscription** the sheet says "We will take 8.00 now, then up to 8.00 each month for the next year; you can stop at any time" and the approval is for **the price times 12**, so the first renewal never fails for lack of allowance; it is never "unlimited". One wallet confirmation (a passkey account batches the approval and the buy; a browser wallet may ask twice the first time and says so) |
| 4. Waiting | "Paid. Your payment is being confirmed; this takes about a minute." (the existing `confirming` state, retried by itself) |
| 5. Unlocked | The key arrives and the video plays; focus moves to the player |

**Gift** is "Buy for someone else" on the same sheet: pick a person (who has a wallet linked to their profile) or paste an
address, then the same table plus "This can't be taken back or moved to another address." The app first checks the address: if
it holds code and does not answer the signature check, a warning says the person may never be able to open the gift and
asks for another address. **Gift months** is a picker from 1 to 12 on the subscription option: "You pay 24.00 for 3 months at
8.00 a month for Ben. Ben can watch until 12 Apr. It does not renew by itself." The approval is for that amount exactly.

### 4.3 Viewer: library and subscription management

**My library** lists, from the contract's events for the viewer's address: subscriptions ("Renews on 12 Jan for 8.00" or
"Ends on 12 Jan"), passes (what they cover and, for the middle scope, up to which date), and posts owned, with gifts given
shown separately. Each subscription has: "Cancel renewal" (says "You keep access until 12 Jan"), "Keep my subscription" (after a cancel, or
after months were gifted: turns renewal back on with no payment, `resume`), "Renew now" (only inside the window, while
renewal is on), "Top up", and a banner when a price rise is coming ("Price rises to 10.00 on 5 Feb. Keep subscribing?").

### 4.4 Words: errors (what happened, what to do next)

A pure core module `packages/creaton-core/src/storage/access-copy.ts`, in the shape of `launchpad/auction-copy.ts` (a table
from error to sentences, a test that walks the contract's error list so a new error cannot ship without words, and
`isUserRejection` for the wallet's "no").

| What went wrong | Words shown |
|---|---|
| Price went up after the screen was drawn | "The price changed to 5.00 while you were looking. Nothing was taken. Look again and pay if you still want it." |
| The split changed | "The shares of this sale changed. Nothing was taken. Look again." |
| You already own it | "You already have this. Nothing was taken." |
| The post is free | "This post is free to open. Nothing was taken." |
| A pass would add nothing | "This pass would not cover anything new yet. Nothing was taken. Try again after the next post." |
| Gift to an address that cannot sign | "This address looks like a contract that cannot sign. The person may never be able to open this. Choose another address." |
| Gift months out of range | "Choose 1 to 12 months." and, if the end would be over a year ahead, "That would put the end more than a year ahead. Choose fewer months." |
| Keep my subscription after it ended | "This subscription already ended. Subscribe again to continue." |
| Pair change waiting | "This change takes effect on 12 Feb. Your co-signer can cancel it before then." |
| Not enough dollars | "Your wallet has 2.00 and this costs 4.00. Add dollars, then try again." |
| Allowance too low for a renewal | "Your monthly payment could not be taken. Top up, then renew by 5 Feb to keep watching." |
| Subscription price above what you agreed | "The price rose to 10.00. You agreed to 8.00. Keep subscribing at the new price?" |
| Renewal too early | "You can renew from 27 Jan. Nothing was taken." |
| Renewal window passed | "This subscription ended. Subscribe again to continue." |
| Not for sale / pass not offered | "The creator does not sell this on its own. Try a pass or a subscription, or back the project." |
| Sales paused | "Buying is paused for now. Nothing was taken. Try again later." |
| You said no in your wallet | "You cancelled in your wallet. Nothing was taken." (existing wording) |
| Waiting for the chain | "Your payment is being confirmed. This takes about a minute." |
| Too few key servers answered | "You have paid, but too few key servers answered. Try again in a minute; your payment is kept." |
| Header not found (creator's file) | "This post was sold without its lock. You were not charged. Tell the creator." (the buy button is not shown) |
| Claim: pot cannot take less than 1.00 | "There is not enough to send yet (the project's pot takes at least 1.00). It stays safe and adds up." |
| Claim: nobody backs the project | "The pot has no backers, so it cannot take money yet. Choose an address instead, or wait." |
| Could not read the chain | "Could not check the price. Nothing was taken. Try again." |

### 4.5 Which files to extend

The screen-by-screen list of files to extend and add is in the Technical details (section I). The work is split across the
steps of section 6.

### 4.6 Accessibility

- The price and split are a real table with a header row, not a picture; amounts are text, with "dollars" on the first
  mention (the existing rule: every money figure says dollars).
- The Buy button's accessible name includes the price and the post ("Buy this video for 4.00 dollars"). One owner for the
  label: no icon plus text both named.
- Every status line ("being confirmed", "paid", "unlocked") is a polite live region; nothing moves on its own. After the key
  arrives focus goes to the player, not to the sheet's close button.
- The gift field has a visible label and an error line tied to it; the confirm repeats the person's name and short address.
- Touch targets are at least 44 px on a 360 px phone; subscription actions are separate buttons, never a menu that needs
  hover.
- No meaning by colour alone ("ends" and "renews" are words); dates are written out ("12 Jan"), not relative only.
- Keyboard: the sheet traps focus, Escape closes it, the pass choices are a radio group with arrow keys; the same actions
  work from pointer, keyboard and screen reader (Review-Proven Rule 8).

---

## 5. Key keepers' and storage keepers' cut

**Where it accrues.** Inside `AccessSales`. Every sale adds the platform part, the key part and the storage part to **three
global buckets** (one storage slot together). They are not per plan: there is no operator network contract yet that wants a
per-plan figure, and the cut is a fixed percentage of each sale, never a count of bytes or seconds.

**How it is claimed.** `sweep(bucket)` can be called by anyone. It sends the whole bucket to the bucket's **sink** and
tells the sink how much arrived. A sink is set by the owner with 14 days' notice and must be a contract.

| Bucket | Sink | Status |
|---|---|---|
| Platform | Creaton's own pot (a Treasury, by `addRevenue`) or an address | Can be set now |
| Key keepers | The key network's pay-out contract | **Not built.** STORAGE-PRIVATE-AND-PAY.md 5.2 designs `KeyNetwork.sol`. At launch the part is 0, so the bucket stays empty and nothing is held |
| Storage keepers | A fund-in function on the storage network | **Not built.** `StorageNetwork.sol` has a fee out to the pot but no way in for sale shares. At launch the part is 0 |

**What is not decided:** how a sink divides its money among operators (by seat, by proven period, by stake). It must not be
per-byte or per-second metering; that belongs to the open questions. **What this means at launch:** the key and storage parts are 0 in the contract (and the
contract refuses a non-zero part while its sink is unset, 3.3), so no money is held for people who cannot claim it and the buy
sheet promises operators nothing. When the networks exist, the owner sets the sinks first and then raises the parts, each with
14 days' public notice and never for a sale already made; until then the platform owner's key is trusted not to point a sink
at itself (the notice is the only brake). Decision O8.

---

## 6. Build plan

Sizes are an engineer's estimates for one agent, not measurements. **Light** means reading, writing files and running
one single-file `node --test`; **heavy** means `forge`, `cargo`, full `pnpm test`, `vite`, Playwright or anything that
starts a chain or a browser. No heavy command may run while the measurement run is on.

| # | Step | What | Tests and the guard that breaks if removed | Size | After | Heavy to verify |
|---|---|---|---|---|---|---|
| 0 | CORS on the key server | Allow the browser to call the key server from the app's origin (SEAL-SPIKE.md finding: a page cannot call a key server today). `POST /v1/fetch_share` sends `content-type: application/json`, so the browser first sends an OPTIONS preflight; `GET /v1/service` needs the headers too. The allowed origins are configuration, not code. New dependency: `tower-http` (the crate has only `tower` today), which must pass `deny.toml` | Router tests: (1) an OPTIONS preflight (Origin, `Access-Control-Request-Method: POST`, `Access-Control-Request-Headers: content-type`) answers with the allow headers; (2) a POST with an Origin carries `Access-Control-Allow-Origin`; (3) `GET /v1/service` carries it; (4) an origin not in the list gets none. **Guard:** a layer that sets the header on responses but does not answer OPTIONS fails test (1); remove the layer, all four fail | 0.5 day | none | cargo |
| 1 | Ids in core | `access-ids.ts`: `itemContentId`, `contentKind`, `splitContentId` kinds; fixture `test-fixtures/access-ids.json` (hex of period and item ids); sealing refuses a period block with the top bit; desk refuses to ask for one | Existing `seal-math` and `seal-vectors` tests unchanged and green. **Guard:** make `itemContentId` clear the top bit, the fixture test fails | 1 day | none | no |
| 2 | Contract A: registry and rule | `AccessSales` with items (publish, flags, numbering), `hasAccess` and `why` for both kinds, composition with PlanAccess, the seller row, no money yet | **Rows that exist in this step:** items row 1 (free), row 5 (backing), row 6 (seller); periods row 3 (backing) and row 4 (seller); the period passthrough. Differential fuzz against PlanAccess for period ids on plans with no terms written; a fresh-plan test where a backer opens a period id with no `setPeriodBackersFree` call; `hasAccess` never reverts. **Rows 2 to 4 of items and rows 1 and 2 of periods need money and are tested in steps 3, 4 and 5 with their own guards.** **Guard:** drop the period passthrough, the differential fuzz fails; store the period switch as "on" instead of its inverse, the fresh-plan test fails; flip the item bit test, the item rows fail | 3 days | none | forge |
| 3 | Contract B: money | Prices, `buyItem(plan, n, to, ...)` (with `to` and `AlreadyOwned` for free or owned items, so the interface does not change in step 4), split with remainder to creator, accrual buckets, `claim` (with the payout seat check, 3.8), `sweep`, `maxPrice`/`maxCutBps`, the one-dollar check, reentrancy lock | The split vector table of 3.3 (shared with step 8); invariant: balance at least owed; a malicious token that re-enters; buy works when the payout address reverts; a post that is free is refused; `handOver`, `takeSeat`, `claim` pays the pot. Item row 2 (bought). **Guard:** give the dust to the platform, the 4,000,001 and 100,001 vectors fail (the sum test alone would still pass); remove the lock, the re-entry test fails; drop the seat check, the handover test fails | 4.5 days | 2 | forge |
| 4 | Contract C: passes and gifts | Three scopes, the rebuy rule of 3.4, boundary at the same second, gifts to `to` | Pass boundary one second either side; gift gives `to` and not payer; the ABI has no transfer or refund function; rebuy allowed after a new item and refused before one, for each scope. Item row 3 and period row 2 (pass). **Guard:** change `<=` to `<`, the same-second test fails | 1.5 days | 3 | forge |
| 5 | Contract D: subscription | `subscribe` (later of paid-until and now, plus 30 days), `resume`, `renew` window, `cancel`, `setMaxPrice`, the price-rise rule of 3.6, prepaid gift months with a per-month price check | Window edges one second at a time; at most one pull per cycle; never above `maxPrice`; cancel stops pulls; a new subscriber's first renewal succeeds with the approval the app makes; gift then subscribe never lowers `paid_until`; cancel then subscribe on day 41 ends on day 90; rise then rise, rise then fall, rise due in the renewal second; pause 10 days across a window then renew succeeds. Item row 4 and period row 1 (subscription). **Guard:** remove the window check, the "second renew in a row" test fails; use `now` instead of the later of the two, the day-90 test fails | 3 days | 3 | forge |
| 6 | Contract E: owner | Split change with notice and caps, **sinks** (the platform one first; key and storage ones when those networks exist), the `NoSink` rule, pause with `unpausedAt`, two-step owner, payout change notice, Pair signers with the safe-direction and 14-day rules of 3.8 | Caps hold; a non-zero key or storage part with no sink is refused; pause keeps `hasAccess` and `claim`; a real Pair as seller: one signer cannot lower a price or flag free before 14 days and the other cancels. **Guard:** remove the cap, the over-cap test fails; remove the 14-day delay for a Pair signer, the dump test fails | 2 days | 5 | forge |
| 7 | Gas pins and deploy | Measure every call, pin ceilings from the measurement (as the pot's tests do), add the contract to the deploy script and fixture JSON, wire `contracts/seal` into CI (it is not in `_ci-contracts.yml` today) | A test per ceiling. **Guard:** a deliberately heavier version fails the pin | 1.5 days | 6 | forge |
| 8 | ABI and core reads | `access-sales-abi.generated.ts` via `scripts/seal-app-abi.mjs`; `access-read.ts`; `access-split.ts` mirrors the Solidity math and reads **the same** fixture `test-fixtures/access-split.json` (the vector table of 3.3, dust cases included) as a Solidity test | Fresh-ABI test (the `abi-fresh` pattern); split vectors on both sides. **Guard:** change the rounding in JS only, or give the dust to the platform on one side only, the shared vector fails | 2 days | 3 | no (single-file node tests) |
| 9 | Desk and copy | `SealDesk` picks a contract by namespace; `access-copy.ts` and its walk-the-errors test; refusal "needs a purchase" | Header sealed for contract A is not opened with contract B's address; every contract error has words. **Guard:** add an error to the ABI without words, the walk test fails | 2 days | 1, 8 | no |
| 10 | Key server story | Extend the ignored chain test `plan_keys.rs` or a new one: items, passes, subscription renew, old PlanAccess period still served by the old paywall address | Story assertions per way; old and new ids on one server. **Guard:** remove the new address from `PAYWALLS`, the item steps refuse | 2 days | 2 to 6, 9 | cargo, anvil |
| 11 | Web: creator Selling card | `SellingCard`, `PriceDialog`, `PrivateChoice` price and switch, publish step, **Edit a post** (price, free, not for sale), **Earnings** (owed amount, send now, the 1.00 minimum copy), **Sell older posts** (re-seal action), the price-rise banner text | View-model tests under `node --test`; press budgets. **Guard:** drop the expected-number check, the stale-number test fails | 4.5 days | 7, 8, 9 | playwright (fake chain) |
| 12 | Web: buy, gift, library | `BuySheet` (the subscription approval is price times 12), `GiftDialog` (with the contract-address warning and the gift-months picker), `Library`, `SubscriptionCard` (including "Keep my subscription"), lock-note button; on "Unlocked" the app saves the header into the buyer's library (3.5 and section 7) | View-model tests; error copy; accessibility checks (names, live regions). **Guard:** remove the `maxPrice` the sheet sends, the price-moved test fails; send an approval of one price, the first-renewal test fails | 5.5 days | 11 (or 8, 9 in parallel) | playwright (fake chain) |
| 13 | Renewal keeper | `scripts/access-keeper.mjs` (+ lib): finds subscriptions inside the window from events, calls `renew`, calls `claim` when `owed` is at least 1.00, retries with backoff, writes a cursor file, never pulls twice | Lib tests with fake chain; one proof on anvil. **Guard:** drop the "already renewed" read, the double-pull test fails | 2 days | 5 | anvil |
| 14 | Browser proof | `scripts/access-sales-proof.mjs`: real anvil, real pot, three key servers, headless browser: buy, play, subscribe, renew, cancel, gift | Each guard broken once (as SEAL-SPIKE.md does) | 2 days | 10, 12, 13 | anvil, cargo, chromium |
| 15 | Outside review | Contract and the new id rule | | external | 14 | no |
| 16 | Test network launch | A deploy script with the **owner's key** from the environment (not anvil's development keys: `DeploySpike.s.sol` is local only) that records the deployed address; three key servers hosted with `CREABUZZ_KS_PAYWALLS` set to PlanAccess and `AccessSales`; the keeper hosted; the app build variables set. Needs decisions O14 and O15 (who runs what) | One buy on the test network by a person who is not the developer; each of the three servers refuses a non-buyer. **Guard:** drop one address from the servers' list, the item opens on only some servers and the 2-of-3 check fails | 3 days (hosting not included) | 14 | hosting, a chain |

**Built, step 0 (CORS on the key server).** Files: `crates/creabuzz-key-server/src/lib.rs` (`AppState::with_allowed_origins`,
`OriginError`, `parse_origin`, `cors_layer`, one `.layer(cors)` in `router`), `src/main.rs` (reads `CREABUZZ_KS_ALLOWED_ORIGINS`),
`Cargo.toml` (`tower-http.workspace = true`) and `Cargo.lock` (one line: the crate now lists a dependency the workspace
already locked at 0.6.11 and `buzz-relay` already uses, so no new crate enters the build). Tests (all in `src/tests.rs`, run as
router tests with `tower::oneshot`): `a_preflight_from_an_allowed_origin_is_answered_for_both_post_paths`,
`the_post_itself_carries_the_allowed_origin_even_when_refused`, `a_served_share_carries_the_allowed_origin`,
`the_service_info_carries_the_allowed_origin`, `another_origin_gets_no_cross_origin_headers_and_the_default_allows_none`,
`credentials_are_never_allowed_and_the_allow_list_is_never_a_wildcard`,
`the_limits_still_hold_behind_the_cross_origin_layer_and_refusals_stay_readable` (rate cap, body cap and read cap, each with
the page still able to read the refusal) and `a_page_can_read_the_wait_time_of_a_not_yet_confirmed_backer`. The crate's 36
unit tests pass (the 28 older ones unchanged), fmt and `clippy --all-targets -D warnings` are clean. Where this fills in or
departs from the text above:
- **Configuration is a builder and an environment variable, not a `Config` field.** `Config` is a public struct that callers
  build with a literal, so a new field would break every caller; `with_allowed_origins` sits next to `with_limits`. The
  variable is `CREABUZZ_KS_ALLOWED_ORIGINS`, comma-separated exact origins (`https://app.example.com`, a port is allowed,
  case is ignored). **Default: none**, so an operator who does nothing allows no page. A start-up with a bad entry stops
  with a sentence that names it.
- **Never a wildcard, never credentials.** A `*` anywhere, a path, a trailing slash, a login part or a scheme other than
  http and https is refused when the list is read. No `Access-Control-Allow-Credentials` is ever sent (a request is
  authorised by its signature, not a cookie). `http://` is accepted for `http://localhost:5173` in development.
- **The layer is outermost.** A preflight is answered before the per-IP limit and costs nothing (no chain read, no token),
  and the 413, 429 and 503 refusals carry the header too. Without that a page would see a bare network error instead of
  "too many requests". The existing caps are untouched and tested behind the layer.
- **Methods, headers, age.** GET and POST; the one request header `content-type`; `Access-Control-Max-Age` 600 seconds.
  `Retry-After` is exposed to the page (the "not confirmed yet" answer sends it, and a page cannot read a response header
  that is not listed).
- **What "an origin not in the list gets none" means exactly.** The library withholds `Access-Control-Allow-Origin` from an
  unlisted origin but still writes the allowed-methods line on its preflight. That is harmless (a browser refuses the real
  request without the origin header, and the methods are public) and the test asserts the header that gates, not the line.
- **Not decided here:** a keeper reward stays an open owner question and nothing in this step touches money.
- `cargo-deny`: the pinned `bin/cargo-deny` (0.19.0) runs here. `bans`, `licenses` and `sources` are ok with the change.
  `advisories` fails, but on a fresh advisory database for crates already in the lock (bincode, chrono, ecdsa, serde_json,
  url, and others); none is `tower-http`, and this step adds no crate to the lock (one dependency edge only).
  `deny.toml` was not edited.

**Built, step 1 (ids in core).** Files: `packages/creaton-core/src/storage/access-ids.ts` (new: `ITEM_BIT`, `isPeriodNumber`,
`isItemNumber`, `itemTail`, `kindOfTail`, `itemContentId`, `periodContentId`, `contentKind`, `splitAccessId`),
`test-fixtures/access-ids.json` and `access-ids.test.mjs`. Where this deviates from or fills in the text above:
- `splitContentId` is **unchanged** (raw four bytes, as appendix A says); the table's "splitContentId kinds" is the new
  `splitAccessId`, which returns plan, kind and number.
- `KeyRequest` gained an optional `kind` ("period" or "item"). `KeyRequest.period` still carries the raw number
  (`0x80000000 + item` for an item). The player (`openVideoKey`) always sends the kind its access block says and refuses,
  without asking any desk, a block whose number names the other kind; `SealDesk` refuses a request whose `kind` disagrees
  with the number, before any header is read or server asked (both answer `not-held`; no new refusal words). A request with no
  `kind` behaves exactly as before.
- Access blocks: `Access` is now `PeriodAccess | ItemAccess`; scope `"item"` carries `item` where `"period"` carries
  `period`, never both (parsing refuses a block with the wrong field for its scope). The video key's lock binds the **raw four
  bytes**, so period 7 and item 7 can never open each other's lock. Reading stays wide (`isPeriod`, `planContentId`,
  `parseAccess` and the live-head parser still take every number to 4,294,967,295, so old files parse; a test pins this).
- "Sealing refuses a period block with the top bit": `Sealing.finish` and `Sealing.lockKey` refuse it, and so do the
  creator-side live clocks (`onePeriod`, `fixedPeriods`; `LiveSealer.rekey` has the same check, not separately tested). `Sealing.finish` takes `item` instead of
  `period` for an item block. `sealPeriodKey` stays raw on purpose (the "period 4294967295" test in `seal-ibe.test.mjs`
  must keep passing); items use the new thin `sealItemKey`.
- Not done here, left for steps 8 and 9: the desk's list of access contracts (`SealNetwork.access` is still one address) and
  the Rust side of the id vectors.

**Built, step 2 (contract A: registry and rule).** Files: `contracts/seal/src/AccessSales.sol` (new, 5,461 bytes of runtime
code, limit 24,576) and `contracts/seal/test/AccessSales.t.sol` (50 tests; `PlanAccess.sol`, its 38 tests and `contracts/pot`
are untouched). Rows that exist: items 1 (free), 5 (backing), 6 (team); periods 3 (backing passthrough) and 4 (team). Where
this deviates from or fills in the text above:
- **Constructor is `(launcher, planAccess)` for now.** `owner` and `split` arrive with step 6 (steps 3 and 6 add them); the
  dollar is read once from `Launcher.platform()` and stored. `planAccess.launcher()` must equal `launcher` (`WrongLauncher`),
  so a plan key can never mean two projects. `periodSeconds` is read once from `PlanAccess` (it is immutable there) instead of
  being called on every `hasAccess`, which saves the `periodSeconds()` call counted in 3.12.
- **The differential fuzz is exact for everyone except the plan's own team.** "Equals PlanAccess for any user" cannot hold for
  the runner and a Pair's two signers: row 4 (team) makes them yes for every period that has started, which PlanAccess does
  not. So the fuzz covers every non-team user, the zero address and unknown plans, plus item-kind ids of a plan with nothing
  published (always no), and a second assertion pins the team: yes exactly when the period has started. The same run is
  repeated with the period switch off (every non-team answer is then no).
- **Seller is the plan's runner only, for now.** A single Pair signer cannot publish or change anything in this step (a Pair
  contract itself cannot call here, and the safe-direction and 14-day rules of 3.8 are step 6), so `_requireRunner` is the one
  place step 6 widens. The team **row** of the rule does include both Pair signers, as in 2.2. A test pins the current refusal
  (`test_aPairSignerCannotPublishBeforeStepSix`); step 6 replaces it.
- **Prices are stored and bounded now** (0, or `MIN_PRICE` to `MAX_PRICE`; `PriceTooLow`, `PriceTooHigh`) because the item slot
  and `publishItem` carry them; nothing reads them yet. `setItem(plan, n, price, flags)` and `publishItems` (batch of at most
  `MAX_BATCH`, an empty batch is a no-op) are in. Numbers stop at 2^31 - 1 (`TooManyItems`), so an item id never wraps into
  period ids.
- **Additions to the error and event lists (K, E):** errors `WrongLauncher`, `BadFlags`, `UnknownItem`; event
  `PeriodBackersSet(plan, on)`. Step 9's walk-the-errors test must include them. The read `termsOf` is replaced for now by
  `periodBackersFree(plan)`; the `terms` struct of D arrives with the steps that need its other fields (the period switch is
  a plain `mapping(bytes32 => bool) _periodBackersOff`, still stored as the inverse).
- **Team row reads the runner now, never cached** (a hand-over moves it: tested), and every call to a contract it does not
  control (Treasury `quote` and `runner`, Launcher `isPair`, Pair `first` and `second`, PlanAccess) is a try/catch to "no". The
  `isPair` gate is what stops `first()` being called on an address with no code, which would revert the whole call; a test with
  a runner that answers `first()` but is not a registered Pair pins it.
- **Build note for whoever runs `forge` in a fresh worktree:** `contracts/lib/*` are git submodules and `forge build` runs
  `git submodule update --init --recursive` on all nine when they are empty (1.7 GB, including very large repos). Only
  `forge-std` and `openzeppelin-contracts` are used by `contracts/seal`; copy those two from another checkout (without `.git`)
  and put any file in the other seven directories. forge still prints "Missing dependencies" and tries to clone; it fails
  harmlessly (`--offline` does not stop it).

**Built, step 3 (contract B: the money).** Files: `contracts/seal/src/AccessSales.sol` (now 11,891 bytes of runtime code, limit
24,576), `contracts/seal/test/AccessSalesMoney.t.sol` (new: 56 tests, 3 invariants, 4 helper contracts),
`contracts/seal/test/AccessSalesFixture.sol` (new: the world every AccessSales test starts in, moved out of
`AccessSales.t.sol`, which keeps its 50 step-2 tests; `PlanAccess.sol`, its 38 tests and `contracts/pot` are untouched) and
`packages/creaton-core/test-fixtures/access-split.json` (the split vectors of 3.3, shared with step 8). In: `buyItem(plan, n, to,
maxPrice, maxCutBps)`, the split with the dust to the creator, three shared buckets, per-plan `owed`, `claim`, `sweep`, the
payout address with its notice (`proposePayout`, `applyPayout`), the one-dollar check, the transient lock, item row 2 (bought).
**Added to the interface:** `owns`, `splitOf`, `currentSplit`, `owedOf`, `poolOf`, `sinkOf`, `payoutOf`, `pendingPayoutOf`, `owner`;
events `ItemBought`, `Claimed`, `Swept`, `PayoutProposed`, `PayoutApplied`; errors `AlreadyOwned`, `NotForSale`, `PriceAboveMax`,
`CutAboveMax`, `BalanceTooLow`, `AllowanceTooLow`, `TokenMisbehaved`, `Reentrancy`, `NothingToClaim`, `NoSink`, `BadSplit`,
`NothingPending`, `NotYet`, `BelowPotMinimum`, `PotHasNoBackers`, `PotRefused` (step 9's walk must include them). Where this
deviates from or fills in the text above:
- **Constructor is final: `(launcher, planAccess, owner, split, sinks)`.** The design's four arguments cannot be tested with the
  target split (2% keys, 3% storage): the contract must refuse a non-zero key or storage part with no sink "at deployment", so
  the sinks have to be given at deployment. `sinks` is three addresses; a key or storage sink must be a contract (`BadAddress`),
  the platform sink may be any address, none may be the contract itself or the dollar. At launch: `split = (500, 0, 0)` and no
  sinks. Caps in the constructor: each part at most 1,000, the three at most 2,000 (`BadSplit`).
- **Not built here, and step 6 adds them without touching anything below:** `proposeSplit`/`applySplit`, `proposeSink`/`applySink`,
  `pause`/`unpause` (a `whenNotPaused` guard on the buy functions and `unpausedAt`), `transferOwner`/`acceptOwner`, `cancelPending`
  and the Pair-signer rules in `_requireRunner`. `owner` is stored and has no power yet; `currentSplit()` returns a zero `pending`
  and `pendingAt` until then, so its shape does not change.
- **`sweep` sends the whole bucket with a plain token transfer and does not call the sink** (the design said it "tells the sink how
  much arrived"): there is no sink interface to call yet, and a call would let a sink block its own sweep. The sink reads its
  balance or the `Swept` event. **Finding for step 6 and O8:** a plain transfer into a `Treasury` is not `addRevenue`, so
  "the platform's sink is Creaton's own pot" cannot be a Treasury address as the table in section 5 says; it needs a one-line
  forwarder contract that calls `addRevenue`, or a sink kind in `applySink`.
- **The payout address has a notice here, not in step 6,** because `setBy` and `setSeat` can only be written by `applyPayout`.
  A proposal records who made it and in which seat (`Treasury.agentEpoch`); `applyPayout` refuses it (`NothingPending`) unless
  the same runner is still in the same seat, so after a hand-over the new runner cannot adopt the old runner's address and the old
  runner cannot apply it (`NotSeller`). `claim` honours the address only while `setBy == runner()` and `setSeat == agentEpoch()`.
  Both halves are tested on their own (the real pot only moves the runner by moving the seat too, so one test uses a pot that
  moves one without the other). Proposing zero switches back to the pot, with the same 7 days. The address may not be the
  contract or the dollar. A Pair-run project cannot call `proposePayout` at all, so it keeps the pot.
- **`maxCutBps` is compared with the split in force (`platformBps + keyBps + storageBps`),** not with the rounded parts of this
  one sale: the buyer's ceiling is on the rule, and the rule is what the owner can change.
- **`claim` into the pot turns the pot's refusal into three readable errors** (`BelowPotMinimum`, `PotHasNoBackers`, `PotRefused`)
  because the app's copy table needs them and the Treasury's own errors are not in this contract's ABI. Each leaves the money owed.
  It also checks that exactly the claimed amount left the balance (`TokenMisbehaved` otherwise). `claim` to an address needs no
  backers.
- **Order of refusals in `buyItem`:** `to` zero, unknown plan, wrong dollar, unknown item, `AlreadyOwned` (free, or `to` bought it),
  `NotForSale` (no price, or flagged), `PriceAboveMax`, `CutAboveMax`, `BalanceTooLow`, `AllowanceTooLow`, then the pull. The pass
  check of 3.5 ("a pass covers it") goes next to `AlreadyOwned` in step 4. A free post with a price is `AlreadyOwned`, not
  `NotForSale`.
- **Gas, first look (warm, inside one test, so lower bounds; step 7 pins from cold calls):** buy 124,116 for the first sale of a
  plan, 48,413 for the next in the same word, `claim` into the real pot 144,378.
- **Dollars sent straight to the contract** stay in it, owed to nobody; the balance is at least everything owed and held, exactly
  equal when nobody makes that mistake (both are invariants).
- **Guards, each broken once and seen to fail (step 3):** dust to the platform (vector `100001` and both fuzzes fail; the
  sum-only checks would not), no lock (five re-entry tests fail), no seat check (two tests: "seat back" and "each half on its own"),
  no runner check (the "each half on its own" test), no `maxPrice`, no `maxCutBps`, no free check, no owned check, no balance-delta
  check, owed not zeroed in `claim`. **Finding against the plan's guard line:** dropping *only* the seat check does **not** fail
  the plain `handOver`, `takeSeat`, `claim` test, because a hand-over also changes the runner and the runner half still catches
  it; the seat half is guarded by the "seat back" test (the old runner gets the seat again, the count has moved on) and by the
  test that moves each half alone. Dropping both halves fails the plain hand-over test too.

**Built, step 8 (ABI and core reads), against the step-3 contract.** Files: `scripts/seal-app-abi.mjs` (now one generated
file per contract: `TARGETS.planAccess` and `TARGETS.accessSales`; the plan-access output is byte for byte unchanged),
`packages/creaton-core/src/storage/access-sales-abi.generated.ts` (excluded from Biome in `packages/creaton-core/biome.json`
like the others), `access-split.ts`, `access-read.ts`, `access-sales-testing.mjs` (a stand-in node that decodes every call
with the generated ABI, for the web view-model tests of steps 11 and 12) and the tests `access-split.test.mjs`,
`access-read.test.mjs`, `access-sales-abi.test.mjs`. Where this deviates from or fills in the text above:
- **No separate "until when" read yet.** The contract has no `passOf` or `subscriptionOf` when the reads were written (steps
  4 and 5). `readWhy` gives the reason and `lasts` (`for-good`, `while-paid`, `while-backing`, `while-free`, `while-seller`);
  the paid-until date and the pass scopes are added to `access-read.ts` when those functions are in the generated ABI. The
  reason table already has codes 3 and 4 because the contract already names them.
- **Reads give codes, not words.** Reasons, buy states and `lasts` are names for `access-copy.ts` (step 9) to speak; nothing
  user-facing is in these files.
- **`readSaleQuote` checks the chain against the shared rule.** It reads `currentSplit` and `splitOf(price)` and throws
  `UnreadableAnswer` when the contract's division is not what `splitPrice` gives, so a screen never shows a division the
  vectors do not allow. It also returns the two ceilings a buyer signs (`maxPrice` = the price shown, `maxCutBps` = the cut
  in force).
- **`buyStateOf` mirrors `buyItem`'s order of refusals** (unpublished, free, owned, not for sale), so a free post that also
  carries a price reads "free", as the contract says `AlreadyOwned` for it.
- **Constants are held to `AccessSales.sol` itself.** The reason codes, flag bits, price bounds, caps and the item bit in
  JavaScript are compared with the `public constant` lines of the Solidity source in a test (skipped, saying so, when the
  source is not there).
- **The ABI file is a snapshot of the build at the time it is generated.** Every contract step that adds or changes a function
  must re-run `node scripts/seal-app-abi.mjs`; `access-sales-abi.test.mjs` fails (against `contracts/seal/out`, and against
  a fresh build when `forge` is on the path) until it is. The core test skips its fresh-build compare where `forge` is not installed, so CI runs `node scripts/seal-app-abi.mjs --check` as its own step of `forge-seal`, after `forge build` (added with the review fixes below); on a machine without `forge` only the compare against an existing `out/` runs.
- **Not built here (the next steps do it):** `passOf`, `passPricesOf`, `subscriptionOf`, `effectivePrice`, `renewable`,
  `termsOf` reads; the desk's list of access contracts (step 9); any write builders (`buyItem` call data, approvals), which
  belong with the buy flow of step 12.

**Built, step 9 (desk and copy).** Files: `packages/creaton-core/src/storage/seal-unlock.ts`, `key-desk.ts`, `video-unseal.ts`
(small edits), `access-copy.ts` (new) and the tests `access-copy.test.mjs` (11) and `seal-desk-contracts.test.mjs` (9);
`seal-unlock.test.mjs` and every existing PlanAccess flow are untouched and still green. Where this deviates from or fills in
the text above:
- **The desk's list.** `SealNetwork.access` is now `string | readonly string[]`, so every existing caller (scripts, proofs, the
  web) keeps working with one address. `accessContractFor(network, namespace)` is the whole of "pick by namespace";
  `SealDesk` and `unlockPeriodKey` both ask under the matched contract (the request's `paywall`) and answer `bad-answer`
  before any server is asked when the header's namespace matches none (this is the old "another contract" refusal, now for a
  list). A bad address in the list throws `RangeError` in the desk's constructor (a wrong setting fails where it is read).
  The key cache stays keyed by `period:plan` (both contracts seal the same period key, 2.4; an item's tail differs), so the
  desk still asks the servers once.
- **`sealedKeyFor` still returns one header.** A re-sealed period has two headers (old and new); the store returns the newest.
  This is enough because the sales contract's period row 3 composes PlanAccess, so the new header opens for backers too. If a
  store ever needs both, `sealedKeyFor` can return a list; not built.
- **"Needs a purchase" is a refusal of the desk, not of the server.** New `KeyRefusal` `needs-purchase` (words in `key-desk.ts`:
  "This video is for sale. Buy it, or take a pass or a subscription ..."). A server only says "no" (403), so the desk says
  `needs-purchase` instead of `not-paid-up` when every answering server refused **and** the header's contract is listed in the
  new optional `SealNetwork.sells`. A device without `sells` keeps saying `not-paid-up` (nothing changes for old settings).
  It outranks `not-paid-up` in `firstDeskWithKey` (weight 7, `stopped` 8). The web's `lockedWords` and `backersLockWords` fall
  to their default for it, so no screen breaks; step 12 gives it the buy button.
- **"Carrying the price"** is an optional `priceOf({contract, plan, kind, number})` on the desk: called only for
  `needs-purchase`, and a throw or `null` leaves the price out (the refusal stands; the Buy button reads the price itself). The
  price rides on `KeyAnswer` and on `openVideoKey`'s refusal (`price?: bigint`); `video-session` and the web do not carry it
  further yet (step 12). For a period id there is no single price, so a caller's hook returns `null`.
- **Copy.** `access-copy.ts`: `accessProblem(error, context)` (wallet "no", contract refusal by revert data or by name, plain
  fallback), `accessRefusalOf`, `walletSaidNo`, `errorsWithoutWords(abi)`, `ACCESS_STATE_WORDS` (confirming, too few key servers,
  no lock, could not read, gift to a contract, months, a change waiting for a co-signer) and `isUserRejection`. Figures the
  error does not carry (the new price, the balance, a date) come in through an optional context. The table already holds the
  words for every error of section K that the later contract steps add (`BadScope`, `AlreadyRenewing`, `NoSubscription`,
  `NotRenewing`, `TooEarly`, `TooLate`, `BadMonths`, `TooFarAhead`, `Paused`, `NothingQueued`, `NotOwner`) plus the dollar
  library's `SafeERC20FailedOperation` and the dollar's own insufficient-balance and allowance errors (read as `BalanceTooLow`
  and `AllowanceTooLow`). **Any error a later step adds that is not in K fails the walk until it has words**, which is the guard.
  The walk reads the generated ABI and, separately, the `error` lines of `AccessSales.sol` (skipped, saying so, when the source
  is not there).

**Built, step 4 (contract C: passes and gifts).** Files: `contracts/seal/src/AccessSales.sol` (now 13,703 bytes of runtime
code, limit 24,576), `contracts/seal/test/AccessSalesPass.t.sol` (new: 49 tests, 4 of them fuzz, with their own oracles),
`contracts/seal/test/AccessSalesMoney.t.sol` (the invariant handler also sets pass prices and buys passes, so the three money
invariants now cover passes) and `contracts/seal/foundry.toml` (read access to `./out`, for the ABI test; `PlanAccess.sol`, its
38 tests and `contracts/pot` are untouched). In: the three scopes, `setPassPrices` (runner only; a Pair signer is step 6),
`buyPass(plan, scope, to, maxPrice, maxCutBps)`, `passOf`, `passPricesOf`, the pass check in `buyItem`, item row 3 and period
row 2, events `PassPricesSet` and `PassBought(plan, to, payer, scope, price, boughtAt)`, error `NotOffered`. Gifts of posts and
passes both take `to`; gifts of **months** are step 5. Where this deviates from or fills in the text above:
- **The rebuy rule is stated once, as "the pass must add something", and is a little stricter than the per-scope lines of 3.4 in
  one place.** Forever: a holder of "forever" can buy nothing (`AlreadyOwned`); a first "forever" is always allowed. So far plus
  12 months: allowed when the person has none yet (even with no post published, because it reaches posts not made yet), or
  when the newest post was published after `yearAt + 365 days`. So far: allowed when at least one post exists and the newest
  one is **not reached by any pass the person already holds** (the per-scope line said "after the stored time of this scope";
  the two agree for a holder of that scope alone, and the wider rule also refuses a "so far" bought on top of a year pass that
  already reaches the newest post, which would add nothing). The pseudocode in B left two cases open that this fixes: a first
  "so far plus 12 months" with no posts would have reverted `AlreadyOwned` through `0 > 0 + 365 days`.
- **Order of refusals in `buyPass`:** `to` zero, unknown plan, wrong dollar, `AlreadyOwned` (the pass adds nothing), `NotOffered`
  (price zero), `PriceAboveMax`, `CutAboveMax`, `BalanceTooLow`, `AllowanceTooLow`, then the pull. As with items, a pass that
  would add nothing is `AlreadyOwned` even if the scope is no longer offered, so a buyer is never told "not offered" about
  something they cannot use anyway.
- **`BadScope` is not needed:** `scope` is an enum, so the ABI is `uint8` and a value above 2 reverts in the decoder before the
  contract runs. (The generated ABI for step 8 will show `uint8`; the app must send 0, 1 or 2.) `BadScope` stays out of the error list.
- **Open question the design does not answer (flagged, not changed):** a plan that sells only monthly periods and has published
  no post cannot sell "so far" at all (`AlreadyOwned`: it reaches no post), and "so far" can be bought again only after a new
  **post**, never because a new **period** started. The pass does cover started periods by the same time rule (period row 2); it
  is only the "does buying again add anything" test that reads posts alone, as 3.4 says. If the owner wants periods to count,
  the newest-content time in `_passAdds` becomes the later of the newest post and the start of the current period.
- **Pass reach is one function for both kinds** (`_passCovers(pass, t)`): `t` is a post's publish time or a period's start.
  "So far": `t <= soFarAt`. "Plus 12 months": `t <= yearAt + 365 days`. "Forever": always. A period must also have started
  (checked before, as for every row). Both edges are `<=`, so a post published in the buy's own second (before or after the
  buy in that block) and a post published exactly 365 days later are covered, and one second more is not.
- **Passes are written forward only:** `buyPass` is the only writer, and it writes the block time of the buy for that scope.
  A refused rebuy never changes the stored time. There is no function that moves a pass, a post or money to another address.
- **Guards, each broken once and seen to fail (step 4):** `<=` to `<` for "so far" (14 tests, including the same-second post
  test, the same-second period test and both fuzz oracles); `<=` to `<` for the year (4 tests, including both edge tests and the
  fuzz oracle); the window 364 days instead of 365 (7 tests); no period pass row (6); the period's start computed one period
  late (3); `buyItem` ignoring passes (2); the pass written to the payer instead of `to` (5); no `maxPrice` and `maxCutBps` on
  passes (2); no accrual on passes (6, including the dust fuzz); "so far" always rebuyable (4); the year rebuyable after any new
  post (2); "forever" rebuyable (3); the pass row moved after backing (1); a first year pass needing a post (6); a first "so far"
  allowed with no post (1); no `lock` on `buyPass` (1: the re-entry test); a function that gives a pass away added to the
  contract (1: the ABI list). One guard needed a second try: a name-based
  ban on "refund"/"transfer" in the ABI did **not** fail for a function named `giveAwayPass`, so the ABI test now also pins the
  exact list of state-changing functions (step 5 and 6 extend that list).
- **Gas, first look (warm, inside one test, so lower bounds; step 7 pins from cold calls):** `buyPass` 134,285 for the first
  pass of a plan and 54,585 for the next, `hasAccess` through a pass 11,582.
- **For step 5:** subscription row 4 goes between the pass row and the backing row of items, and before the pass row of periods
  (both places are marked in `_whyItem` and `_whyPeriod`); `_checkPrice` is the price bound for `setSubscription`; the sum of a
  `giftMonths` is at most 12 prices of `MAX_PRICE`, which fits `uint80`/`uint128` (comment at `_accrue`). The canary
  `test_theDeployedCodeFitsTheLimitWithRoomForTheLaterSteps` in `AccessSales.t.sol` asks for under 15,000 bytes; the contract is
  13,703, so step 5 will have to raise that number (the real limit is 24,576) when it lands.

**Built, step 5 (contract D: subscription).** Files: `contracts/seal/src/AccessSales.sol` (now 18,520 bytes of runtime code,
limit 24,576), `contracts/seal/test/AccessSalesSubscription.t.sol` (new: 85 tests, 4 invariants, 1 contract-as-subscriber
helper), small edits to `AccessSalesPass.t.sol` (the list of state-changing functions in the ABI test) and `AccessSales.t.sol`
(the code-size canary, 15,000 to 20,000), and the regenerated `packages/creaton-core/src/storage/access-sales-abi.generated.ts`
(`PlanAccess.sol`, its 38 tests and `contracts/pot` are untouched; the plan-access ABI file is byte for byte the same). In:
`setSubscription`, `subscribe`, `renew`, `cancel`, `resume`, `setMaxPrice`, `giftMonths`, the reads `subscriptionOf`,
`effectivePrice`, `renewable`, item row 4 and period row 1, events `SubscriptionPriceSet`, `Subscribed`, `Renewed`, `Gifted`,
`Cancelled`, `Resumed`, `MaxPriceSet`, errors `NoSubscription`, `AlreadyRenewing`, `NotRenewing`, `TooEarly`, `TooLate`, `BadMonths`,
`TooFarAhead`, `Paused`, `NotOwner` (all already in K and already have words in `access-copy.ts`). Where this deviates from or
fills in the text above:
- **`pause` and `unpause` are pulled forward from step 6**, because the step 5 test list asks for "pause 10 days across a window
  then renew succeeds" and the late edge of the window reads `unpausedAt`. Built: `paused`, `unpausedAt` (one slot with `owner`),
  owner-only, both idempotent (pausing a paused contract, or unpausing one that is not paused, does nothing and does not move
  `unpausedAt`), and a `whenNotPaused` guard on `publishItem`, `publishItems`, `buyItem`, `buyPass`, `subscribe`, `giftMonths` and
  `renew`. **The events are `SalesPaused` and `SalesUnpaused`, not `Paused` and `Unpaused`:** Solidity does not allow an event and
  an error (`Paused`, in K) to share a name. Step 6 still owns: `transferOwner`/`acceptOwner`, the rest of the owner's powers, and
  the full pause tests (`claim` and `sweep` under a pause); `test_aPauseStopsEverySaleAndEveryRenewalAndNothingElse` already pins
  what stops and what keeps working, except `claim` and `sweep`.
- **The first subscription price applies at once.** The rule of 3.6 says a price above the one in force waits 14 days; read
  literally, a plan that has never offered a subscription (price 0) would wait 14 days to open one, with nobody to give notice to.
  So a rise **from zero** applies at once; every rise from a non-zero price waits. A subscriber's `maxPrice` still guards anyone who
  has an old record. A Pair signer's "offer the subscription" is queued 14 days in step 6 regardless.
- **A rise that is due is folded into the price before a new price is compared.** The storage rule of 3.6 leaves a hole: a rise to
  10 that came due but was never written (nobody touched the plan), followed by a new proposal of 12, would put the price back to the old
  8 until 12 is due, because `subPrice` still held 8. `setSubscription` settles a due rise first (`_settled`), so the price in
  force never goes down by proposing a rise. Test: `test_aNewRiseAfterADueRiseStartsFromTheDueRiseNotFromTheOldPrice`.
- **`renew` ignores `maxCutBps`; only `maxPrice` guards a renewal.** The design's `subs` slot holds `paidUntil`, `maxPrice` and
  `renewing`, nothing for the cut, so the ceiling the subscriber signed at sign-up is not remembered. The split can change only
  with 14 days' notice and a renewal never costs the subscriber more than `maxPrice`; what can change is how the same price divides
  (the creator's share). Storing `maxCutBps` (it fits in the same slot: 8 + 8 + 1 + 2 bytes) is a decision for the owner, not built.
- **`renew` does not read the Launcher or Treasury** (a subscription exists only for a plan that was known and in this dollar
  when it was written, and neither changes), which keeps it at 24,515 gas warm; `subscribe` and `giftMonths` do check the plan.
- **The late edge is as written: the later of `paid_until` and `unpausedAt`, plus 7 days, for every subscription.** Flagged, not
  changed: a subscription that lapsed long before a pause, but whose owner left renewal on with an allowance and a balance, can be
  renewed by anyone for 7 days after any later unpause (a pause that did not cross its window gives it a window). The pull is
  one the subscriber agreed to and is bounded by `maxPrice`, but it is a pull they may have forgotten. A fix, if wanted: store
  `pausedAt` beside `unpausedAt` and extend only subscriptions whose normal window had not closed when the pause began. Pinned by
  `test_theLateEdgeAfterAnUnpauseAppliesToEverySubscriptionAsDesigned` so a change is a decision.
- **Both edges of the window are inclusive** (`paid_until - 3 days` and `paid_until + 7 days`, the second counted in seconds), the
  same in `renew` and in `renewable`, which share one internal function and so cannot disagree (a differential fuzz also checks it).
- **`renewable(plan, subscriber)` returns `(ok, reason)` with codes the design did not give:** `RENEW_OK` 0, `RENEW_PAUSED` 1,
  `RENEW_NO_SUBSCRIPTION` 2, `RENEW_NOT_RENEWING` 3, `RENEW_TOO_EARLY` 4, `RENEW_TOO_LATE` 5, `RENEW_NOT_OFFERED` 6,
  `RENEW_PRICE_ABOVE_MAX` 7, `RENEW_BALANCE_TOO_LOW` 8, `RENEW_ALLOWANCE_TOO_LOW` 9: the order of refusals of `renew`, and each
  maps to the error `renew` reverts with. The keeper (step 13) reads it instead of simulating the call. Step 8's `access-read.ts`
  should mirror these constants (its source-held constants test does not cover them yet).
- **`resume` order of refusals: `NoSubscription`, `TooLate`, `AlreadyRenewing`.** A subscription that lapsed with renewal still on says
  `TooLate` ("subscribe again"), not `AlreadyRenewing`. `cancel` on a subscription whose renewal is already off reverts
  `NotRenewing` (not a silent no-op); `setMaxPrice` works after the paid time ran out too (so a renewal refused for its price inside
  the late edge can be fixed). `resume` and `setMaxPrice` store the caller's `maxPrice` as given; `subscribe` stores the
  uint256 ceiling clamped to the uint64 slot (the top of the slot means "no limit": no price can be above `MAX_PRICE`).
- **`giftMonths` accrues the split of the whole amount** (`months` times the price, one division, the dust to the creator), and
  `Gifted.price` is that whole amount, as `ItemBought.price` and `PassBought.price` are what was paid. A gift to `to == msg.sender`
  is allowed (a prepayment). `to`'s `renewing` and `maxPrice` are never written, so a never-subscribed recipient has `paidUntil` set,
  renewal off and ceiling 0; they switch renewal on with `resume` and no payment.
- **The 365-day horizon is `now + 365 days`, inclusive** (`MAX_PREPAID`), for `subscribe`, `giftMonths` and, in principle, `renew`
  (which can never reach it: the window ends within 3 days of `paid_until`). Both edges are pinned to the second.
- **Size.** 18,520 bytes of 24,576: step 6 has about 6,000 bytes. If its owner functions, queued Pair changes and sinks do not fit,
  move the owner functions into a library as 3.1 says. The canary `test_theDeployedCodeFitsTheLimitWithRoomForTheLaterSteps` now asks for under 20,000.
- **Gas, first look (warm, inside one test, so lower bounds; step 7 pins from cold calls):** `subscribe` 148,521 for the first
  on a plan and 62,324 for the next, `renew` 24,515, `giftMonths` 64,320, `cancel` 5,576, `hasAccess` through a subscription 14,170.
- **Guards, each broken once and seen to fail (step 5).** Window: early check removed (6 tests, including the "second renew in a
  row"), late check removed (4), `unpausedAt` ignored (3). End maths: base `now` instead of the later of the two (21 tests,
  including cancel-then-subscribe on day 41 giving 71 instead of 90, gift-then-subscribe giving 50, subscribe in the window), year
  limit removed (2). Ceiling and wallet: `maxPrice` ignored on renewal (3), the gift ceiling on the total instead of per month (5),
  the pull from the caller instead of the subscriber (6), the exact-amount check of the pull removed (3 fee-token tests, one of them
  the sign-up, renewal and gift one), renewal without the lock (2 re-entry tests). Cancel and resume: cancel that leaves renewal on (10), renewal that ignores a cancel (4),
  a gift that switches renewal on (3), sign-up that leaves renewal off (43), `resume` allowed after the end (2). Price
  rule: a rise due exclusive (7), a rise that does not restart (2), a fall that keeps the waiting rise (2), a new price compared with
  the unsettled one (2). Access rows: item row removed (5), period row removed (9), `>` to `>=` (1). Pause: not blocking
  `subscribe` (1), not blocking `renew` (1). The test file's own oracle (`testFuzz_theEndOfAccessFollowsTheModelAndNeverMovesBack`,
  1,000 runs of 16 random steps) checks `renewable` against `renew` and the end against an independent model.
- **For step 6:** `_requireRunner` is still the one place that widens for Pair signers; `setSubscription` is runner-only now. The
  ABI test lists every state-changing function (now 20); step 6 extends it. `whenNotPaused` is in place; `pause` and `unpause`
  exist. For step 7: the gas numbers above. For step 8: regenerate with `node scripts/seal-app-abi.mjs`; add `subscriptionOf`,
  `effectivePrice` and `renewable` reads and the `RENEW_*` constants to `access-read.ts`.

**Built, step 6 (contract E: owner).** Files: `contracts/seal/src/AccessSales.sol` (now 23,720 bytes of runtime code, limit 24,576,
856 bytes of room), `contracts/seal/test/AccessSalesOwner.t.sol` (new, 47 tests, 2 fuzz at 1,000 runs), `test/AccessSales.t.sol`
(the Pair-signer test now says a signer is a seller; the size canary asserts under 24,576 and keeps 576 bytes of room under 24,000),
`test/AccessSalesPass.t.sol` (the ABI list test gained the eight step-6 functions), `contracts/seal/foundry.toml` (read access to
`./out` for the ABI test), `packages/creaton-core/src/storage/access-copy.ts` (words for `NeedsNotice`), `access-read.ts` (comment),
and the regenerated ABI. Full suite: 332 passed, 0 failed (285 before this step); `forge fmt --check` clean; core tests 2,543 pass.

New interface: `proposeSplit` / `applySplit` and `proposeSink` / `applySink` (owner, 14 days' notice, caps and the NoSink rule checked at
propose and again at apply), `transferOwner` / `acceptOwner` (two steps; `transferOwner(0)` withdraws the offer), `cancelPending(plan)`
(any seller, either Pair signer included) and `applyQueued(plan)` (anyone, once due). Reads: `queued(plan)`, `pendingSinks(bucket)`,
`pendingOwner`, and `currentSplit()` now returns the real waiting split and its due time. Events: `SplitProposed`, `SplitApplied`,
`SinkProposed`, `SinkApplied`, `OwnerProposed`, `OwnerChanged`, `ChangeQueued`, `ChangeCancelled` (no `ChangeApplied`: applying emits
the ordinary `ItemChanged`, `PassPricesSet` or `SubscriptionPriceSet`). Errors: `NeedsNotice` (new; words added to `access-copy.ts`) and
`NothingQueued`; `NothingPending` is reused for split, sink and owner-accept, `NotOwner` for owner-only.

Pair rules as built (O2-A): a signer acts at once only in the safe direction (raise a price, mark not for sale, switch an offer off, raise
the monthly price, switch the backers-free period switch either way). Lowering, marking free, or offering something new is queued for 14
days (`PRICE_NOTICE`) in one slot per plan; either signer cancels, anyone applies when due. A queued change dies with the seat it was
queued in. Payout address changes stay runner-only, so a Pair project's money goes to the pot. `isPair` is asked of the Launcher before
`first()` / `second()` are read.

Deviations and things the design left open:
- **Publishing is not in the 3.8 table.** A signer may publish only a closed post (not for sale on its own, not free); opening it is a
  queued `setItem`. Strict, and slow for Pair projects (one queue slot per plan). The one-line relaxation is `_requireClosed`.
- **The BACKERS flag is not part of "more open"** (reversible, and backing is the core product). Rank is FREE < price < not for sale.
- **One queue slot per plan, `cancelPending(plan)` takes no key, and `applyQueued` is new** (the design had no way to apply). A newer
  loosening replaces the older and restarts the notice. Pass changes use `KEEP` per axis: the safe axes are written now, only the cut is
  queued. A queued item change overwrites a later at-once change to the same item when it applies; either signer can cancel.
- **`applySplit` and `applySink` are explicit owner calls, not automatic.** Sales between the due time and the apply use the old split; a
  sweep during a sink notice goes to the old sink. Renewals pay the split in force when pulled (as in step 5).
- **No reentrancy lock** on `cancelPending`, `applyQueued` and the owner functions: they move no money, and every buy reads its price
  before any token call. They keep working during a pause (a pause stops sales, renewals and nothing else).
- **Open: "Creaton's own pot" as the platform sink.** A plain transfer to the pot is not `addRevenue`, so the platform sink needs a one-line
  forwarder contract or a sink kind. Not built; the platform bucket simply holds its money until a sink is set. Step 7 must decide.
- **Size.** The queue cost about 2.2 KB and the owner functions about 2.2 KB. If step 9 needs more room: pack `Queued` into one slot,
  move the owner functions to a library (3.1), or move the queue to a "Pair desk" contract. Optimizer runs=1 saves only about 160 bytes.

Guard breaks (each mutation applied to the contract alone, whole suite run, restored; every one failed at least one test): cap on one
part removed (6 failing), cap on the total (4), NoSink at propose and apply (6), NoSink not re-checked at `applySplit` (2), 14-day wait
removed from `applySplit` (4) and `applySink` (4), a key or storage sink may be zero while its part is set (2), a sink need not be a
contract (4), a sink may be this contract or the dollar (6), owner transfer without accept (4), accept by anyone (4), accept by
`address(0)` (2), signer's item change at once (18), signer's pass cut at once (6), signer's monthly cut at once (4), signer publishes an
open post (4), FREE not ranked as open (4), cancel by anyone (2), apply ignores the seat (2), apply ignores the notice (6), apply rewrites
kept axes (2), signer needs no Pair vouching (114), pause blocks claim (2) / sweep (2) / price change (6) / the queue (2), a newer
proposal or queued change keeps the old notice (2 and 2), signer can set a payout (4), period switch runner-only (4), a split change
applied to a past sale (2), cut ceiling removed (12).

**For step 7:** measure cold-call gas for `proposeSplit`, `applySplit`, `proposeSink`, `applySink`, `transferOwner`, `acceptOwner`,
`cancelPending`, `applyQueued` and the signer paths of `setItem`, `setPassPrices`, `setSubscription`. The constructor is
`(launcher, planAccess, owner, split, sinks)`: deploy with the owner, `Split(500, 0, 0)` and no sinks. Keep the size canary. Add
`contracts/seal` to CI. **For step 9:** `NeedsNotice` and `NothingQueued` words are in place; show a queued change and its date from
`queued(plan)`.

**Built, step 7 (gas pins and deploy).** Files: `contracts/seal/test/AccessSalesGas.t.sol` (new: 57 tests, 56 pins and the list test),
`contracts/seal/test/DeploySpike.t.sol` (new: 1 test), `contracts/seal/test/AccessSalesAbiReader.sol` (new: the ABI-reading helpers
moved out of `AccessSalesPass.t.sol`, which now inherits them, so the "no function moves access" test and the "every function has a pin"
test read the interface one way), `contracts/seal/script/DeploySpike.s.sol`, `contracts/seal/foundry.toml`,
`.github/workflows/_ci-contracts.yml` and `ci.yml`, `scripts/ci-selection.test.mjs` (two scenarios), `Justfile` (`seal-build`,
`seal-test`) and section 3.12 above. **The contract is unchanged** (23,720 bytes, 856 left; `PlanAccess.sol`, its tests and
`contracts/pot` untouched). Full suite: 390 passed, 0 failed (332 before this step), `forge fmt --check` clean. Where this
fills in or departs from the text above:
- **Pins are measured as the first call of a test, not with `--gas-report`.** The task said "from `forge test --gas-report`"; that
  flag turns on isolation (each call a transaction of its own), which adds 21,000 and the calldata and cannot be told apart from
  a regression by a ceiling that was set without it. So each pin is `gasleft()` around one cold call (3.12 says how); the
  gas report was run as a cross-check and its maximum for `publishItem` equals the anvil receipt (103,637). `setUp` detects
  isolation with an empty call to a probe contract and then skips the pin (`vm.skip`), so `forge test --gas-report` shows the gas tests as skipped and a run that checked nothing cannot look green. A transaction costs
  14,000 to 18,000 more than the pinned figure (receipts on anvil, listed in 3.12).
- **The ceiling is the measured number plus 5%** (`HEADROOM_PCT`), not the generous round numbers the pot's tests use: with 10% a
  2,100 extra cold read in `hasAccess` (5%) would pass. Gas of a call is a fixed function of the compiler and the EVM rules, so
  the margin is for forge-version drift only. The cost: a regression under 5% passes (a 5,000 extra write on a 106,000 buy did).
- **The dollar of the pins is `PlayDollar`**, not the mock (`QuoteToken`), whose switches add about eight cold reads to every
  transfer. A real dollar will cost a little more per pull; unmeasured.
- **Deploy script.** `DeploySpike.s.sol` deploys `AccessSales` right after `PlanAccess` with the launch values of step 6 (`Split(500, 0, 0)`,
  no sinks, owner `SALES_OWNER` or founder A) and writes `sales`, `salesBlock` and `salesOwner` into the fixture JSON; the
  existing keys are untouched, so the key-server test and the proofs that read them still work. `FIXTURE_FILE` (new, optional) names
  another output file, so `DeploySpikeTest` runs the script in-process without touching a fixture someone made with anvil. The
  script was also run on anvil (`forge script ... --broadcast`) and the contract used through `cast`: publish, buy, pass,
  subscribe, pot claim, cancel, resume, renew after 27 days, pause and unpause all went through, and the item opened for the buyer.
  `DeploySpike.s.sol` is still local-only (anvil keys); the test-network script with the owner's key is step 16.
- **Open item of step 6, decided: "Creaton's own pot" as the platform sink is not built here.** A sink is changeable with 14 days'
  notice (`proposeSink` / `applySink`), so no redeploy is needed to add one later. At launch the platform bucket has no sink (it
  holds its money safely) or an ordinary address chosen by the owner. If O8 chooses the pot, a one-line forwarder contract that
  calls `Treasury.addRevenue` is deployed and set as the platform sink; it is not part of `AccessSales`.
- **CI.** New job `forge-seal` in `_ci-contracts.yml` (checkout with submodules, Foundry, pinned solc, `forge fmt --check`, `forge build`,
  `node scripts/seal-app-abi.mjs --check`, `forge test`), gated on `push || contracts`. Its result is the new output `seal_contracts_result`, checked by the existing
  `Contracts` check in `ci.yml` beside the launchpad result (no new required check name). The `contracts` path filter gained
  `packages/creaton-core/test-fixtures/**` (the Solidity tests read the shared vectors there); `ci-selection.test.mjs` has a scenario for it and
  one for `contracts/seal/**`. **Not run:** the workflow itself (no Actions here); the selection test was run with the real paths-filter
  action (46 pass) and YAML parsed. The whole seal suite takes about 20 seconds with a warm build; cold CI will add the compile (via_ir).
- **`foundry.toml`:** `script = "script"` and `[invariant] runs = 256, depth = 500` (forge's defaults, written down), `isolate = false`
  with its reason, and the comment on `./out` now names both tests that read it.
- **For step 9:** keep the size canary and the deploy pin; every new error or event only adds code, so re-measure `deploy` and the
  size, and rewrite the pins (and 3.12) in the same change if they move.
- **For step 10 (key server story):** read `sales` and `salesOwner` from `deployments/seal-spike-<chainid>.json`; the server's
  `CREABUZZ_KS_PAYWALLS` takes `access` and `sales`. The owner is founder A's key unless `SALES_OWNER` is set, and the `Split` is 5/0/0.
- **Guards, each broken once and seen to fail.** An extra storage write in `_accrue` and, in the same run, an extra cold `PlanAccess`
  call at the top of the item rule: 17 pins failed (9 for buys, passes, subscriptions and renewal; 8 for the item `hasAccess` rows).
  Two buys that should have been caught by a 5,000 extra write did not fail (+5,000 on 106,000 is under 5%; one subscribe failed by 5
  gas): that is the price of a 5% ceiling. An extra write in `pause` fails the `pause` pin (a first attempt wrote a field packed into
  the same slot, cost nothing, and rightly did not fail). A 3,000-byte function added fails the `deploy` pin. A new state-changing
  function fails the list test ("a state-changing function with no gas pin"). Deploy script: the owner defaulting to founder B, a 7%
  split, the `sales` key not written, `SALES_OWNER` ignored: each fails `DeploySpikeTest`. CI selection: the fixtures path removed
  from the filter fails its scenario.

**Built, review fixes of steps 1 to 9.** A review of the first wave found the guards below missing (the line was taken out of
`AccessSales.sol` and no test failed) and three claims or checks that were wrong. The contract is **unchanged** (23,720 bytes,
the gas pins as they were); only tests, the CI job, one core file, one web file and this note changed.
- **New guard tests (13 Solidity, run with `forge test --match-test guard_`).** `applyQueued` on an empty queue of a plan that
  was never handed over; the middle pass price kept when only another price is cut; `applySink` checks the split again; the
  sink rule reads its own bucket's part (with unequal parts, in both directions); a ceiling above 64 bits is stored as the top
  (fixed example and a fuzz); a payout proposal dies even when the same runner gets the seat back; a dollar that takes an
  extra fee on the way out is refused by `claim` (address and pot routes) and `sweep`, and a dollar that hands over too much
  is refused on a buy; a second `pause` or `unpause` emits nothing; a backing rule that reverts answers "no"; a one-second
  period plan saturates both the period count and the period a post came out in. Each was seen to fail with its line taken out
  (list in the report of the change).
- **Periods stop at 2^31 - 1, not 2^32 - 1.** The top bit of the tail marks an item, so the highest period an id can name is
  `0x7FFFFFFF`. The saturation of the period count at the top of a `uint32` still matters: without it a plan past 2^32 periods
  would wrap round and close every period.
- **The ABI snapshot check now runs in CI** (`node scripts/seal-app-abi.mjs --check`, a step of `forge-seal` after `forge build`).
  Before, only the core test compared the snapshot, and it skips its fresh-build half where `forge` is missing.
- **A run in isolation mode is no longer green.** `_pin` skips the test under `--isolate`, `--gas-report` or `FOUNDRY_ISOLATE`,
  so those runs show the 56 gas tests as skipped.
- **Web and core type-checks.** The video page confirmed a kept key for any access block, but only a period block has a period;
  it now does so only for `scope === "period"`. `openVideoKey` built a refusal with a price by spreading a value typed as
  either answer; it now builds the refusal member explicitly. Both were type errors the `.mjs` core tests cannot see: check
  them with `tsc` over `web` with `@creaton/core/*` pointed at this worktree (`web/node_modules/@creaton` resolves to the main
  checkout).
- **Not changed, on purpose:** the last branch of `applyQueued` stays an `else` (an explicit `else if` for the subscription
  kind would change the code, the size and the pins; the empty-queue guard and its test cover the one way a zero record
  reached it). The clamp of `k` in `_backedWhenPublished` stays: it is reachable on a plan with one-second periods (its guard test
  does it), though not with a month.

**Built, step 10 (the key-server story on a local chain).** Files: `crates/creabuzz-key-server/tests/sales_keys.rs` (new),
`tests/common/mod.rs` (new: the harness that `plan_keys.rs` carried, moved out so both tests share it) and `tests/plan_keys.rs`
(its story is untouched; it now imports the harness). **No production line of the key server, of `AccessSales.sol`, of the deploy script
or of the pot changed.** The servers run exactly as for plan periods, with `CREABUZZ_KS_PAYWALLS=<PlanAccess>,<AccessSales>` (read
from the `access` and `sales` keys the deploy script already writes) and the access cache off. Tests, all with three real server
processes and a real anvil chain (the three chain tests are `#[ignore]`, run with `--ignored`; each starts its own chain, so time
travel in one never moves another; 8.6, 9.1 and 7.6 seconds here):
- `items_are_opened_by_buying_being_given_being_free_and_backing` (46 checks): a stranger gets only the free post; a buyer gets the one
  post and, in the block before the servers' read block (the `safe` block in this test) has the sale, the answer is "not confirmed yet" (state `confirming`), then yes;
  a backer gets the post flagged "backers get this free" and not the others (D3); a gift opens for the recipient and not for the payer,
  nor for anyone else; the plan's seller opens their own posts; a post never published opens for nobody, the seller included; period 0
  and an item of the same plan side by side on one server, the period through the sales address (backer yes, buyer no) and through the
  old paywall address (backer yes, nobody else, not even the seller: only the sales contract has the seller row); the old paywall answers
  no to an item id for a backer and for the buyer; the plan's period switch off (the backer loses the period through the sales contract
  and keeps it through the old paywall, and keeps the flagged post), the flag off on one post (the backer loses it), both on again; a
  contract the servers do not serve (request names it, or the header was sealed for it, or an item header goes to the old address, or a
  period header goes to the sales address) is a 400 from all three servers with the right words; a server whose list lacks the sales
  address says "paywall not served" for items and still serves the old paywall's periods, so with one server short the item still opens
  (2 of 3) and with two short it does not, and the refusal says why; the contract's own `why` equals the reason the servers released on
  (1 free, 2 bought, 3 pass, 4 subscription, 5 backing, 6 seller; 0 on every refusal), read at the servers' read block (`safe` in these tests).
- `passes_reach_by_time_to_the_second` (35 checks): "so far" opens a post made ten seconds earlier, one made in the very second of the buy
  and not one made a second later; two buyers one second either side of the second period 1 starts (the one in that second opens period
  1, the one a second earlier does not, both open period 0); "so far plus 12 months" bought in the second period 2 starts opens the post
  made in the last second of the 365 days and the period that starts in that second, and not the post a second later nor the period a day
  later; "forever" opens all of them, two years on too; a period that has not started opens for nobody (a forever pass included); a
  stranger is refused all of it.
- `subscriptions_open_while_paid_and_close_when_they_lapse` (21 checks): active (posts, period 0 and a post made after signing up),
  cancelled nine days before the end (still open, `paidUntil` unchanged: D2), renewed by someone else two days before the end (30 days
  from the old end), open one second before the end and refused in the second it ends (`paidUntil > now`, strict), a renewed one that is
  not renewed again refused at the end, a gift of two months open for the recipient and not the payer, a stranger refused, signing up
  again opens again. The approval is price times 12 and the renewal goes through.
- `item_ids_match_the_shared_vectors` (no chain, runs in every `cargo test`): the Rust id builder (`item_content_id` in the test harness)
  and `plan_content_id` give the bytes of every id in `packages/creaton-core/test-fixtures/access-ids.json`, and the reserved bit is what
  tells them apart; the chain test also checks that `AccessSales.itemId` gives the same bytes as the Rust builder.
Results: the crate's 36 unit tests, `plan_keys` (1) and the four tests above pass (`cargo test -p creabuzz-key-server -- --include-ignored
--test-threads=1`); `cargo fmt --check` and `clippy --all-targets -D warnings` are clean. **Guards, each broken once and seen to fail
(then restored; the contract with `git checkout`, so `forge build` and `seal-app-abi.mjs --check` were re-run clean):**
- the sales address left out of the servers' list (the plan's exact guard line): all three chain tests fail (400 "paywall not served" where
  a 403 or a share was expected), the vectors test passes;
- the access cache on (600 s): the lapsed-subscription test fails at "refused in the second it ends" and the period switch fails at "backing
  opens no period" (a cached yes outlives the switch); the pass test passes, as passes never lapse;
- the key server's own list check removed (`paywalls.contains`): the unlisted-contract test fails (the server asked the dollar contract and
  answered 502);
- the key server's header namespace check removed: "a header sealed for another contract does not open" fails;
- the block tag `latest` instead of `safe`: the "not confirmed yet" check fails (the buyer got a share in the newest block);
- `item_content_id` without the reserved bit: the vectors test fails (item 0 is `00000000`, not `80000000`);
- contract, one line each: `_passCovers` "so far" `<=` to `<` fails at "a post made in the very second he bought"; the "so far plus 12
  months" `<=` to `<` fails at "the last second of her 12 months"; the item subscription row `>` to `>=` and, separately, the period row
  `>` to `>=` each fail at "in the second her paid time ends" (item) and "refused period 0" (period); the gift written to the payer
  (`msg.sender`) instead of `to` fails at "dave opens the post erin gave him"; the period switch read the wrong way round fails at
  "alice opens period 0"; the item flag ignored (a backer opens every post) fails at "alice is refused a post for sale that is not flagged".
Where this fills in or departs from the text above:
- **The text said "extend `plan_keys.rs` or a new one": both.** The harness (anvil, deploy, servers, the signing client, `recover`) went to
  `tests/common/mod.rs` (a `#![allow(dead_code)]` module, because each test binary uses a part) and the new story is its own file, so
  neither story grows past what one person can read. New in the harness: `Person::fresh` (a random key with gas from `anvil_setBalance`, so a
  story can have as many people as it needs; anvil has ten), `launched_at`, the exact-time helpers (`next_block_at`, `send_at`,
  `settle_at`: anvil accepts a block time equal to the newest block's, so "the same second" is real) and `seal_id`.
- **The deploy script is reused as is, but each chain now writes its own fixture file** (`FIXTURE_FILE=deployments/seal-story-<port>.json`,
  removed after it is read), so two chain tests never read each other's addresses. `DeploySpike.s.sol` was not touched.
- **Items are sealed before they are published,** as 3.4 says: the creator seals for the number `itemCount` will give, then publishes with
  that number (`publishItem` with `expectedNumber`).
- **What a "no" looks like.** A refusal of a person is always a 403 with state `no_access` (or `confirming`); a contract the server does not
  serve, or a header sealed for another one, is a 400. The tests tell them apart, so "I left the address out of the list" cannot pass as
  "everybody was refused". The key server never speaks of contracts or revert names in either answer.
- **The read block carries its own time,** so a pass or a subscription is read at the read block's second (the `safe` block here), not the newest block's.
  Every boundary above holds at that second, which is what 2.2 says ("every time above is the read block's time").
- **Not found wrong:** the rows of 2.2, the one-second boundaries and the reason codes all held through the servers on the first run of
  each story. The only fixes were to the harness (a client that kept a connection to a server that had been restarted failed once; the
  client now keeps none).
- **Not done here:** a plan run by a Pair (one signer, notice, the other cancels) and pause through the servers (the contract tests cover
  both; the servers see only `hasAccess`); a price rise and the renewal window edges (steps 5 and 13); the renewal itself is a plain
  transaction from a third person here, the keeper is step 13; the JavaScript desk and a browser (step 14); the ignored chain tests are
  not in CI (they need Foundry and a built `contracts/seal`, like `plan_keys`); a node other than anvil (the `safe` tag on a real node is
  unmeasured); the three chain tests were run one after the other (`--test-threads=1`), not side by side; no Rust creator-side helper for
  item ids was added to `buzz-sealed` (the builder lives in the test harness until a Rust tool needs it). Nothing here builds a keeper
  reward, which stays an open owner question.

**Built, step 11 (the creator's Selling card).** Files: core `storage/access-selling-read.ts` (new: passes, subscription terms, pause, the
queued change with the dead-seat rule, the newest posts, and `readSelling`, everything in one `Promise.all`), `storage/access-write.ts` (new: the
call builders, which refuse a bad price, item number, flag or address), `storage/access-sales-settings.ts` (new: `VITE_CREATON_ACCESS_SALES`
and `_FROM_BLOCK`, play-money chains only), one word added to `pot/words/pot-copy.ts` (`sell`, for the failure fallback) and one line of
`access-copy.ts` (`Object.hasOwn` to `Object.keys(...).includes`, because the web build targets ES2020). Web, new folder
`web/src/features/access/`: `lib/selling-words.ts` (the copy module), `selling-view.ts` (pure view model), `selling-send.ts` (one step per
press: the call, the check made again right before sending, the look for an earlier try, the read after it), `selling-ctx.ts`,
`access-network.ts`; `ui/SellingCard.tsx` (behind a quiet wallet gate), `SellingSections.tsx`, `EditPostDialog.tsx`, `PriceDialog.tsx`
(passes and subscription), `PayoutDialog.tsx`, `StepDialog.tsx` (the shared `PotDialog` with a step), `FormBits.tsx`, and `SellingMount.tsx`
(the light mount, in the page's first load). `ProjectPotCard.tsx` now returns the Money card and, beside it, the mount, only for the founder,
on a record this build fits, on a build that names a sales contract. `SellingCard` is its own chunk (`LAZY_CHUNKS` in
`check-bundle-size.mjs`; the entry chunk is 901,333 bytes, under the 1,000,000 budget). Tests and the stand-in:
`web/tests/helpers/fake-sales-chain.ts` and `web/tests/e2e/selling.spec.ts`, run by a fourth build of `scripts/web-pot-mock-e2e.sh`
(`ONLY=sell`; the other builds name no sales contract, so the card is absent and the spec skips).
What is on the card: posts for sale with price and the "backers watch this free" switch, pass prices, the monthly price, backers and the
monthly posts, where sales money goes, earnings with Send now, and the changes that wait with their dates. Every fee table is a real table
with a caption and row and column headers, drawn before saving, from the split in force and the contract's own rounding (the dust goes to
the creator). Tests: core 24 new (`access-selling-read` 14, `access-write` 8, `access-sales-settings` 2); web `selling-view` 30, `selling-send` 26 (stateful stand-in chain), and 15
Playwright specs (render and axe, keyboard by Enter, Space and Escape with focus returning, each send, a stale post, a contract refusal,
a read that fails, a project run by two, a wallet that does not run the project). Results: all pass; `pnpm test` 4,470 of 4,472 (2 skipped),
core 2,566 of 2,571 (5 skipped), typecheck, `pnpm check` (biome, copy, px text, colours, knip), file sizes, build and bundle size clean.
**Guards, each broken once, seen to fail, then restored:** the expected-number check in `postStep` (the stale-number test and two more fail);
the Pair wait rule `waits()` (four fail); `landed` taking an earlier try of another change as this one (two fail); `verify` that does not read
the chain (four fail); the claim's below-the-pot-minimum check (one fails); the fee table's dust to the creator (three fail, including the
shared split vectors); the lowest price bound (four fail); the dead-seat rule of `readQueued` (two fail); `explainSale` returning nothing (one
new test fails); in the browser, the off Send now and off "Make the change" presses that must do nothing when pressed (two specs fail) and
the gate that hides the card from an account that does not run the project (one spec fails).
Where this fills in or departs from the text above:
- **"Price cuts wait 14 days" is only true for one of two people.** The contract applies the runner's own cut, or Free, at once. A change
  that gives something away waits 14 days only for a Pair signer (a lower price, free, opening a closed post, a new or lower pass, a lower
  or first monthly price). A monthly price rise waits 14 days for everyone. The card follows the contract and says each case where it
  happens (the dialog, the pending list with the date, and a note for a Pair).
- **Posts are named "Post N", not by title.** Nothing maps an item number to a post's title yet; that mapping comes with the publish step
  (the Private choice), which is not built here.
- **The reads the card needs were missing from core** (the step 8 note deferred them): passes, subscription terms, pause, the queue.
  They are in the new `access-selling-read.ts`, with their own tests against the shared stand-in.
- **A Pair signer's view.** The card is shown to the founder only. A signer sees the two-people note, makes the changes the contract lets one
  of two make, can cancel a queued change, and sees the payout as "the pot" with no way to change it (payout is for the runner alone).
  Applying a queued change is off until its date.
- **Going back to the pot is also a 7-day change** (`proposePayout` with the zero address), and there is no function to cancel a proposal:
  a newer one replaces it. The card says so under the waiting payout change.
- **"The pot has no backers" is a hint, not a rule.** The card reads the record's backer count to explain a disabled Send now; the
  contract's own refusal stays the authority if the record is old.
- **Keep the current price** (cancelling a waiting rise) is `setSubscription` with the price in force, which the contract treats as a price
  at or below the one in force: it applies at once and drops the waiting rise.
- **The sales address comes from `VITE_CREATON_ACCESS_SALES` only.** `vite.config.ts` does not yet fill it from the deployments file (as
  it does for `VITE_CREATON_PLAN_ACCESS`).
- **Not done here (superseded in wave 3c for the Private choice price and publish step: see LOCK-AND-KEEPER.md "Built, D1" and "Built, D2"):** the Private choice price and publish step, "Sell older posts" (re-seal), the "draft a post about a price rise" offer,
  the Pair signer who is not the founder, a real chain and real wallet (everything above ran against the stand-in), a phone-size run, and
  step 12 (buy, gift, library, built below). The play dollar is the only currency.

**Built, step 12 (the buyer's screens: Buy, gift, library).** Files, core: `storage/access-buy-write.ts` (the calls: approve, buyItem, buyPass, subscribe,
giftMonths, resume, setMaxPrice, cancel, renew; `allowanceFor`; `subscriptionApproval` = price times twelve), `access-buy-read.ts` (`readBuyer`, passes, subscription,
`renewable` with its reasons), `access-library-read.ts` (`readLibrary`: bought, given to me, given by me, from the contract's log with what is true now read from the contract),
`access-buy-testing.mjs` (a stateful model of the contract and its dollar with the contract's own refusals, used by the node tests and by the browser stand-in),
`access-sales-settings.ts` (`parseKeyServers`, `VITE_CREATON_KEY_SERVERS`); edited: `video-session.ts` (a refusal now carries the price and the item number),
`video-build-sealed.ts` and `video-seal-testing.mjs` (an item-scope seal can be built), `pot/send/injected-wallet.ts` (`signMessage`, a `personal_sign`), `pot/send/wallet-types.ts`,
`pot/words/pot-copy.ts` ("Your purchase", "The change to your subscription"). Web `features/access/`: `lib/buy-words.ts` (the copy module), `buy-view.ts`, `buy-send.ts`,
`library-view.ts`, `library-send.ts`, `header-library.ts` (locks kept on the device), `sold-desk.ts` (the key desk of what is sold), `sold-wire.ts` and `gift-check.ts` (browser only),
`ui/BuySheet.tsx`, `ui/BuyMount.tsx`, `ui/SubscriptionCard.tsx`, `ui/Library.tsx`, `ui/LibraryMount.tsx`; edited: `features/video` (`lock-state.ts`, `private-copy.ts`, `watch-wire.ts`,
`PostVideo.tsx`, `PrivateNote.tsx`: the locked state of the player gets the Buy button, no parallel path), `PortfolioPage.tsx` (the library as a lazy section), `scripts/check-bundle-size.mjs`
(`BuyMount`, `BuySheet`, `Library`, `sold-wire` are separate chunks; the entry chunk is 901,716 bytes against 1,000,000), `scripts/web-pot-mock-e2e.sh` (the sales build names the three key servers).
How it works: a locked video whose price the desk can read shows one button, "Watch for 4.00 dollars". It opens one sheet (an alert dialog with a focus trap, Escape closes it, focus returns
to the button) that lists what can be bought (this post, a pass, a subscription; as a gift: months), the split table (what the creator gets, the platform, the people who keep keys safe), the
wallet's dollars and what it is asked to allow, and one confirm. The step is the shared money dialog's: the checks are made again right before the wallet is asked (paused, price, cut, split,
already owned, dollars, allowance), then `approve` and the buy are sent, then the sheet waits until the contract says the purchase holds, closes, and the player asks for the key again. The buy
carries the price shown as `maxPrice` and the cut in force as `maxCutBps`, so a price that rises between the check and the send takes nothing (`PriceAboveMax`). "Unlocked" saves the lock in the buyer's library.
Departures from the text above, and what was found:
- **One dollar allowance serves renewals and purchases.** "Approve exactly the price" would let a post bought by a subscriber overwrite the allowance their renewals depend on. For a post, a pass or gift months the sheet approves what is
  already allowed plus what this press needs, never less (`allowanceFor`), and sends no approve when the allowance is unlimited. A subscription raises the allowance to the price times twelve and never lowers or piles it up
  (`approvalOf` in `buy-send.ts`): with that much allowed already, no approve is sent, so cancelling and subscribing again does not add another twelve months each time. The sheet's sentence about the approval is made from the same
  `approvalOf` as the calls ("You already let Creaton take up to X. ... this raises it to Y in all"), and a test holds the two numbers to each other. With no standing allowance this is exactly the design. The recheck stops a press whose allowance changed since the sheet was drawn.
- **(Superseded by LOCK-AND-KEEPER.md, "Built, C1": the lock now has a published source and a first-time buyer on an empty library can buy; the composer's publish step was not wired then; **superseded in wave 3c: see LOCK-AND-KEEPER.md "Built, D1" and "Built, D2", the composer is wired**.)** **A first-time buyer has no source for the lock, so the web does not sell to one (design 4.4: no Buy when the header is not found).** The creator's publish step is not built and no kind carries the header. `SoldDesk` answers a known person
  who holds no lock `no-lock` (a new refusal: "The lock for this video was not found ... You were not charged ..."), for a post for sale and for one they already own, never `needs-purchase`, so the note shows no Buy and no Try again that
  cannot work. A person the page does not know yet (no account shared) is still told the price; once the wallet is connected `BuyMount` looks for the lock under the post's number (`holdsLock`, the library first, then `published()` when a build has one) and shows
  "not found, you were not charged" in place of the button. So today a buyer can only buy what their device already holds the lock of; the e2e seeds it, and one spec with an empty library shows the note. This must be settled with the publish step (a `published()` source).
- **Passkey accounts cannot ask for the key** (`signMessage` is the injected wallet's only). The lock note's sheet says so, and blocks the press, before any money moves, only where the page will ask for a key afterwards (`needsKey`); a gift, and a pass or
  subscription bought from the library, need no signature at press time and are not blocked (`mustSign`). Signing for a passkey account itself is not done.
- **Gift is a toggle on the one sheet, not a second dialog** (no `GiftDialog` file: a dialog inside a dialog is worse for focus and for screen readers). The address field warns, in plain words, when the address is a contract
  that cannot sign (checked with `eth_getCode` and an ERC-1271 call; the warning does not stop the gift). Months go 1 to 12; the ceiling sent is per month, the total shown is price times months. No resale wording anywhere.
- **Pass and subscribe are options on the sheet**, not separate buttons; the lock note has one button. There is no Buy button on a post card outside the video yet.
- **The library is a lazy section of `/portfolio`**, not a new route; the subscription card shows renews on / ends on, a price-rise notice, Cancel, "Keep my subscription" (raises the allowance to price times twelve only if lower; `setMaxPrice` when
  renewing, `resume` when not), Top up, Renew now, Subscribe again.
- **Until when, and where the creator's share goes, are said before paying.** The sheet says "They can watch until 12 Apr 2027" for gift months, "You can watch until ... After that it renews ..." for a subscription and what the 12-month pass reaches (design 4.2 and 4.3; the end is
  the later of the receiver's paid time and now, plus the months; `endOfChoice`), and the library's pass line says up to which date. The months picker offers only the months that fit inside a year of the receiver's paid time (`monthsAllowed`), and a press
  that would not fit is stopped with the contract's own sentence before the wallet. The split row reads the payout route (`readBuyer.payout`): "The creator's project (into its pot)" by default, "The creator (to their chosen address)" only while the address counts.
  A subscription bought two days before a price rise says it agrees to today's price only, that it will not renew at the higher one unless the person presses "Keep my subscription" in My library, and when. The library's line says "Ends on D unless you keep it" whenever the renewal on that day would be refused
  (price above what they agreed to, a rise in force by then, no longer offered), never "Renews on D".
- **Focus after a press that removes its own button.** The card (and the Selling card) wait for the reads still running after the dialog closes (`use-keep-focus.ts`) and, if focus was lost with what was pressed, move it to the card's heading. The e2e asserts the heading is focused.
  A dollar that cannot be read shows "Nothing was taken" with Try again, never a dead button, and focus lands on Buy when it works.
- A post counts as for sale only when the contract's `why` says none; a post a pass or a subscription already covers is offered nothing.
- Content-id tails of items are `0x80000000 + n`: in JavaScript use `+`, not `|` (which goes negative).
Guards, each broken once and seen to fail, then restored: no `maxPrice` on the buy (5 tests fail, the price-moved test among them); a subscription approving one price (the first-renewal test fails); the allowance lowered to the need (the
standing-allowance test and core's `allowanceFor` test fail); no `maxCutBps` (the cut tests fail); the recheck not looking at the price (3 tests fail); the lock not saved on "Unlocked" (the sold-desk test fails).
Tests: core `access-buy-write` / `access-buy-read` / `access-library-read` / `access-sales-settings`, `video-session-sealed` (the price rides on the refusal; item scope), `injected-wallet` (signs text); web `buy-send` (12), `buy-view` (9),
`library-send` (6), `library-view` (7), `header-library` (5), `sold-desk` (6), `lock-state` (buyOffered), `private-copy` (for sale); the browser spec `web/tests/e2e/buying.spec.ts` (5, in the sales build:
`ONLY=sell SPEC=buying scripts/web-pot-mock-e2e.sh`): the lock note's price, the sheet by keyboard (Enter, Escape, focus back, axe-clean), approve then buy with the price as ceiling, the key asked for after the purchase, a price that moved sends nothing,
a subscription's year approval, a gift, the library (renews on, cancel, keep). The stand-in is `web/tests/helpers/fake-buy-chain.ts` (the core's model behind the node's reads and sends, three key servers behind `page.route`).
Not done here: playing a bought video in the browser (the e2e's video is invented bytes and stops at the key request: step 14), the publish step, passkey signing, a Buy on a post card, a real chain and real wallet, a phone-size run,
the price-rise notice and Top up in the browser (they are node-tested only), and the e2e guard check against the built page (the guards were broken in the node tests only).

**Built, step 13 (the renewal keeper).** Files: `scripts/access-keeper.mjs` (the program; one run is `keep(config)`), `scripts/access-keeper-lib.mjs` (arguments,
key, cursor file, the bounded log scan, the plan, one renewal, earnings, the log; no chain needed), `scripts/access-keeper-lib.test.mjs` (39 tests under
`node --test`) and `scripts/access-keeper-proof.mjs` (the proof on anvil: the real pot, the real `AccessSales`, the real keeper program started
as its own process). `Justfile`: `access-keeper-test` (a dependency of `web-test`, as `seal-keeper-test` is) and `access-keeper-proof` (heavy, run alone).
No contract, core or web file changed: the reads the keeper needs (`subscriptionOf`, `renewable`, `owedOf`) are made in the lib with the generated ABI,
because `access-read.ts` does not have the subscription reads yet (step 12 will want them; they can move there).
What one run does: reads the contract's log (`Subscribed`, `Renewed`, `Gifted`, `Resumed`, `MaxPriceSet`, one `eth_getLogs` filter, paged, halving when the
node refuses) from where the cursor file left off, a few blocks earlier after a run that reached the head (`--overlap`, reorg cover), at most
`--max-pages` pages and `--max-subscribers` people (past that it stops and says which flag to raise; it never forgets people to make room). It reads
each subscriber whose turn it is (the record says when: a month not yet due is not read again until `--renew-within` hours before its end) with
`subscriptionOf` and `renewable`, both put to ONE block, and renews those with `--renew-within` hours or fewer left (default 48; the window opens at 72)
or whose month ran out inside the contract's 7 days, the one that ends first first, at most `--max-renewals`. It never calls `sweep`, and it claims only for
the plans named by `--claim` and `--claim-file` (the creators who asked), when at least `--claim-min` (default 1.00, read in the dollar's own decimals) is owed.
It holds one key, its own gas key (`ACCESS_KEEPER_KEY` or `ACCESS_KEEPER_KEY_FILE`, never printed, never in an error); a renewal pulls from the subscriber
into the plan, never through the keeper. `--dry-run` needs no key and writes nothing, not even the cursor. `--log json` writes one JSON object per decision.
Where this fills in or departs from the text above:
- **Cases that are not failures, and so are never retried by sending.** Renewal off, never subscribed, plan no longer offering it: the subscriber is forgotten
  (a later `Subscribed`, `Resumed` or `Gifted` log brings them back). Dollars, allowance or ceiling too low (`BalanceTooLow`, `AllowanceTooLow`,
  `PriceAboveMax`, and a plan whose subscription the creator has unlisted for now, `NotOffered`): nothing is sent, nothing counts against anyone, they are read again every run, and the month lapses by itself at the end of the 7 days (then
  the subscriber is forgotten). `NotOffered` is kept, not forgotten, because no log event names the people of a plan when its creator lists it again (`SubscriptionPriceSet` carries only the plan): a creator who unlists and lists again
  inside the window keeps everyone's renewal. The proof has a leg for it (day 89). Paused: waits. A person who tops up inside the late window is renewed from that day (the proof: days 30 to 31 are not charged).
- **A failure** (a call that was mined and reverted for another reason, no receipt, a call that went through and did not move the date) counts, waits
  `--backoff` seconds doubling to `--backoff-max`, and after `--max-failures` for the same paid time the keeper gives up on that paid time (terminal: it says
  so in the log and sends nothing for it again, exit code 1 only on the run where it happens). A new paid time (someone else renewed, a gift) clears it. A
  claim has the same record, cleared when what is owed changes. A broken network or a node that refuses to answer stops the run and is never counted
  against a subscriber (a node that is down for an hour must not end every subscription's retries); a key with no coin stops the run, with what was
  done kept.
- **"Never pulls twice" is the contract's rule; the keeper's job is not to spend gas on a second try and not to call losing a failure.** The contract
  refuses a second pull in a cycle (`TooEarly`), whoever calls. The keeper reads the subscriber again right before sending (paid-until moved: someone else
  renewed, nothing sent), and again after any refusal or failed call (moved: "already renewed by someone else"; unmoved and the newest block still says yes: another
  renewal waits in the node's pool, `in-flight`, nothing sent). **Found on anvil:** with several transactions waiting, a node tries a new call on top of the
  pool, so the second keeper's call is refused *before* it is sent. Without the `in-flight` reading the keeper called that "not yet in the window", with the
  old date. And two questions put to "the newest block" can straddle a block that lands between them (the date from before a renewal and the reason from after
  it), which showed up in the same race, so both name one block (`readSubscriberAtOneBlock`).
- **The renewal window is the contract's, the lead is the keeper's.** The design's timeline renews on day 28 (the window opens on day 27); the keeper defaults to
  48 hours before the end so a subscriber has a day after the window opens to cancel or top up, and a day or more is left for retries before access ends.
  `--renew-within 72` renews the moment the window opens.
- **Who "asked for" a claim is a list the keeper's operator holds**, not something on the chain: `--claim <plan>` (repeatable) or `--claim-file`. Nothing on the
  contract records a creator's wish, and the design did not say where it lives; adding it to the contract was out of bounds here. A keeper may be run by the
  creator, or by anyone the creator tells. `claim` pays to where the creator chose (the pot by default), so a keeper that claims wrongly spends gas only.
  The pot's own refusals (`BelowPotMinimum`, `PotHasNoBackers`, `PotRefused`) are waits, not failures: the money stays owed and adds up.
- **Flagged, not changed (it is in the contract, step 5's note):** after a pause the late edge of every subscription moves to the unpause time plus 7 days, so a
  keeper will renew a subscription that lapsed long before the pause if its renewal is still on and it still has the allowance. The keeper follows the
  contract's `renewable`; it does not second-guess it. If the owner wants the narrower rule, it is a contract change (store the pause time), then the keeper needs nothing.
- **One cursor file per keeper process.** Two processes on one file would overwrite each other; two keepers use two files (the proof does).
- **Measured on anvil (the proof):** a renewal costs 78,069 gas in a keeper's transaction (the contract's own warm figure is 24,515; the rest is the cold
  slots and the call's base cost). Nothing per-second or per-MB is involved. Not measured: a node that is slow or loses transactions, a real network, more than
  six subscribers (the scan, the cap and the paging are unit-tested, not run at size).
- **Tests.** Lib, 39: the contract's numbers held to `AccessSales.sol` (reason codes, both window edges, the nine refusals of `renew`), topics, arguments,
  the key, the cursor file (written whole, refused for another contract, chain or plan list, a hand-edited record), the scan (paging, resume, narrowing, a start past
  the head refused), noting a log, the cap, the plan (window edges to the second, each reason to its own place, the cap and its order, waits, giving up, fresh start
  on a new paid time, backoff), one renewal against a fake contract (once; someone else first; the race; two at once; an allowance gone; a refusal after a yes; failure,
  wait, give up; no receipt; went through and did not move; no coin; broken network), earnings (minimum to the unit, order, cap, waits, give-up, the pot's
  refusals), the log. Proof, one run: refusals (no key, no contract, no coin, no cursor written); a dry run that writes nothing; six subscribers to two plans over
  89 days (renewals one pull each and the date exactly 30 days on; a subscriber with no allowance untouched and lapsing after 7 days; a top-up on day 31 renewed from
  that day; renewal off forgotten); the contract refusing a second renewal in the same block (two accounts, no keeper); two keepers started at once on two people, each
  pulled once, one `Renewed` log each, both exit 0; plan A's earnings sent into the pot when asked, plan B's untouched, the platform's share never swept; no key in
  anything printed, no dollars and no allowance on the keepers. It passed four runs in a row after the last change to the keeper's logic (the winner of the race differed between runs).
- **Guards, each broken once, seen to fail, then restored (lib tests):** the "already renewed" read before sending (the no-call test fails: this is the design's
  named guard); a refusal after a lost race counted as a failure (two); the lead window ignored (one); a subscriber who cannot pay counted as a failure (two); no
  give-up (one); no wait after a failure (one); the claim minimum exclusive (one); no step back after a run that reached the head (one); a new paid time not clearing old
  failures (two); the key text in an error (one); a log of another plan noted (one); trusting the receipt instead of the read after the call (three); a pot refusal of
  `claim` counted as a failure (one); a lapsed subscriber kept (one); a refusal from the pool read as "not yet" (one); the two questions put to "latest" instead of one
  block (one). **In the proof:** claims made for every plan, not the asked ones (plan B's earnings were sent: the proof fails on three assertions); a dry run that writes its
  cursor (fails on "a dry run writes no cursor file"; the dry run is given one-block pages so that the periodic save fires).
- **Not done here:** hosting and running a keeper (step 16, decisions O14 and O15); a keeper reward (an open owner question, deliberately not built); the web screen
  that tells a subscriber a keeper exists; reading `renewable` through `access-read.ts`; a run against a real test network or a slow node; a run with thousands of
  subscribers; a failure that the real chain causes (the give-up and wait are unit-tested with fake outcomes, not provoked on anvil).

**Built, step 14 (the browser proof of the whole selling flow).** Files: `scripts/access-sales-proof.mjs` (the story; every claim is followed by a leg that breaks what it relies on),
`scripts/access-sales-proof-world.mjs` (processes and how each is stopped, the chain and its clock, the node in front of the chain, the build and static server of the web app, the keeper run),
`scripts/access-sales-proof-pages.mjs` (one browser page per person with a wallet seam; what the creator's page does to seal a video; the player, locked and buy-sheet checks),
`scripts/access-sales-proof-entry.mjs` and `-node-entry.mjs` (the two bundles: the shared sealing code for the creator's page, and the web app's own browser-test stand-ins for Node). `Justfile`: `access-sales-proof` (heavy, run alone). TRY-IT part 21.
No contract, core or web file changed. What it runs: anvil with a block helper (it mines empty blocks until `safe` has reached the newest block with a transaction, because the key servers read `safe`), the real pot (a project launched the way Start launches one, so the server's numbers about it are tied to the pot), the real `AccessSales`, the real three key servers (two of three, cross-origin from the page, so CORS of step 0 is exercised in a real browser), the web app built for production (a fresh build of about 4 seconds per run, with the chain and the servers named in its build), and the real keeper program as its own process. The video is real: VP9 by the browser's own encoder, `buildSealedVideo` with the item or period scope, `sealItemKey` and `sealPeriodKey` to the three servers, played by the app's player (frames counted, read twice).
The story, in order: the creator sets prices on the Selling card (post, three passes, monthly); a stranger is locked out and all three servers refuse; a buyer reads the sheet, pays once and plays, and the post they did not buy stays locked; a gift (the recipient plays, the gifter does not); the three passes by scope, then a later post (the 12-months and the for-ever pass play it, the everything-so-far pass does not); a price that does not divide evenly; a subscriber (the sheet says 96.00 is allowed, one confirm); a backer (locked with the post's switch off, plays with it on, locked again; the monthly note both ways with the plan's switch); 28 days on, the keeper renews and a second run sends nothing; the subscriber cancels in the library; a post in the paid time plays; the paid time passes (a new tab is locked, the tab left open still plays what it had fetched and asks no server again); 400 days on (the for-ever pass plays, the others do not, the buyer still plays what they bought).
**Fee split.** The numbers in the sheet are compared with the contract's `splitOf` before paying, and with what the contract took in (`owedOf` for the creator, `poolOf(Platform)`) and with what the buyer's balance fell by, after, for the post, the dust price and the first month of a subscription, and for the keeper's renewal.
**Legs** (22 in the run: each must make the check fail, and the proof prints `NOT PROVEN` if one does not): key servers that say yes to anyone (a stranger, the buyer on the second post, the gifter, the everything-so-far pass, the backer with a switch off, the subscriber after the lapse, the 12-months pass after a year, the backer with the plan's switch off) and key servers that refuse everyone (the buyer, the recipient, a pass, the backer with a switch on, the for-ever pass much later) and the node reading the platform's part as 10% (the sheet no longer equals the contract's split, and not what it took in); a keeper that never runs; a clock that never reaches the lapse; a tab that never fetched the key.
**Guards broken once in the web app's own lines** (each restored; the proof stopped at the named line): `SUBSCRIPTION_APPROVAL_MONTHS` from 12 to 1 (the subscriber stage stopped: "the allowance left for the next months is 88.00, it is 0.00": the sheet still says a year, but only one month was approved, so the keeper's renewal would be refused); the platform's part in `splitPrice` rounded up (the dust price: "the sheet shows 3.166666 to the creator and 0.166667 to Creaton, the contract splits 3.333333 into 3.166667 and 0.166666").
**Found while building it (not changed here):**
- The app has no first-time source of the lock (the sealed header a device needs for a post): the proof seeds each device's header library, as step 12's note said. The publish step stays the one missing piece of the creator's side; the proof's creator page does what it will do (seal, put the files up, `publishItem`).
- After a purchase on one card, the other locked cards of the page stay locked until the page is read again (a subscription bought on the second post did not open the third post on the same page). The proof reads another page for it. A person will notice: the card they bought on plays and the one above it does not.
- The key servers answer a sale's refusal with the words of backing, "You do not back this plan for this period.", for a person who has simply not bought the post; the status and state (`no_access`, `confirming`) are right. The words come from the key server's one refusal sentence.
- A fresh purchase can meet "confirming" when the page asks before the block is `safe`. In the proof, before its wallet seam waited for `safe`, a page that met it stayed without a picture for the 90 seconds the check allowed, although the chain's `safe` block held the purchase for most of that time (two of the three servers still answered "confirming", with 120 seconds as their advice). Unexplained: whether the app asked those servers again at all, or the answers were old. On a real network the first key request after a purchase will often meet this, so it needs looking at in step 15 or 16. The proof's seam now answers only after `safe` has moved, and its player check presses "Try again", so the proof does not show how long a person waits.
- The Buy button on a post card is disabled until the wallet gate and the dollar are read, with no word; a person who presses it early sees nothing happen.
- The key servers read the chain at `safe`: a time jump in the test chain must be followed by a block that is `safe` before anyone asks, or the servers answer as of the old clock.
**Not done here:** a real wallet, phones, a real network or RPC, hosted key servers, the real community server (the web app's browser-test stand-ins stand in), the publish step, passkeys, more than a dozen accounts. TRY-IT part 21 says the same.

**After review (step 14).** A leg counts as caught only when the claim itself fails: the proof's checks throw `ProofCheckFailed` (`access-sales-proof-pages.mjs`), and `leg()` rethrows anything else (a page that did not open, a browser error) as a broken run, not a caught leg. The two page legs (`pageLeg`) open the page inside the break (a setup error aborts), run only the check inside it, then lift the break, reload and require the same page to pass the real check, so a leg that "caught" only because the page was already broken now fails the run. The split row is read by the creator row's own label ("The creator's project (into its pot)"), which names where the money goes.

**Order and parallelism.**
- Strictly sequential on one file: 2, 3, then 4 and 5 (they touch separate parts and may be two agents on two branches
  merged in order), then 6, then 7.
- Parallel with the contract track from the start: 0 (Rust only), 1 (core ids).
- Parallel after the ABI is generated (after 3): 8, then 9; web 11 and 12 can start on a fake ABI as soon as 8 lands.
- 13 starts after 5; 10 after 6 and 9; 14 after 10, 12 and 13; 16 last.

### What ships at the first launch (the test network)

**The whole contract ships: steps 2 to 7.** There is no in-place upgrade (3.10): a later addition is a new contract with a new
address and a new seal namespace, so every header already sold must be re-sealed and every library entry is orphaned unless a
legacy rule is built (which 3.10 says is not specified). So a contract without the owner functions (step 6: pause, split
notice and caps, sinks, two-step owner, Pair signers) would have no pause in an emergency and no way to set a sink; one
without passes or gifts would need a new contract to add them. **The cut is made in the screens, the keeper and the review,
not in the contract.**

| What a first launch needs, end to end | Steps | Days, one agent in order |
|---|---|---|
| Key server CORS, ids in core | 0, 1 | 1.5 |
| The whole contract, with its tests | 2, 3, 4, 5, 6, 7 | 15.5 |
| ABI, desk, copy | 8, 9 | 4 |
| Key-server story on a local chain | 10 | 2 |
| Creator screens (price, edit, earnings, sell older posts) | 11 | 4.5 |
| Buyer screens (buy, gift, library, subscription) | 12 | 5.5 |
| Renewal keeper | 13 | 2 |
| Browser proof | 14 | 2 |
| Test network launch (hosting not counted) | 16 | 3 |
| **Total, one agent** | | **about 40 working days** |
| **Critical path with three agents at once** (contract; core and desk and web on a fake ABI; keeper and key-server story) | | **about 22 working days** (about 4.5 weeks) |

These are the engineer's estimates of this note, not measurements; they leave out owner decisions, hosting and waiting. The
outside review (step 15) is **not** counted and belongs before real money, not before the test network.

**What can be deferred without touching the contract:** the gift-months picker and the pass screens (parts of 12), the
"Sell older posts" screen (part of 11; old periods stay backers-only meanwhile), a second keeper, and step 15. Everything else
above is needed to put a buy button in front of a real viewer.

**A smaller first slice** exists (items, free, backers, `buyItem`, the split and `claim`: steps 2 and 3 with screens, about 7.5
contract days) but it is a different, smaller contract. Passes, subscriptions, gifts of months and the owner functions would
then each be a new contract; decision O14 asks the owner and recommends the whole contract.

---

## 7. Threats

| Who cheats whom | How | Mitigation | What stays open |
|---|---|---|---|
| Creator vs buyer | Raises a post's price after the buyer saw it | `maxPrice` and `maxCutBps` in every buy; a changed price reverts and takes nothing | None |
| Creator vs owner of a post | Tries to take access away | No revoke function exists; the contract only adds access | The creator can stop **serving** the header file, and nothing obliges anyone to keep the video bytes. The existing locked key backup (`sealVault`/`openVault`) holds **period** keys by plan and period; an item has no entry there. So on "Unlocked" the app saves the header (with the sealed item's reference) into the buyer's library, which covers a creator who removes the header but **not** a video that no longer exists anywhere. A buyer can own the right to open a post that is gone. Who pays to keep bought videos stored is undecided (O13); an `item` kind in the key backup is not designed (8.2) |
| Creator vs subscriber | Raises the subscription price | 14 days' notice for a rise; the subscriber's own `maxPrice` caps every pull | A creator can still raise prices for new sign-ups after notice; subscribers must tap to follow |
| Creator vs pass buyer | Holds posts back, sells a "so far" pass, then publishes them | Publish times are on chain; the buy screen shows how many posts and what date the pass covers | A creator can still do it; the cure is the "forever" pass, social pressure, and visible history |
| Creator vs buyer | Publishes an item with no key or a wrong key | Seal and upload the header **before** publishing (expected-number check); the app shows "Buy" only if the header is found | The buyer cannot check that the key opens the video before paying, only that a header exists; no refunds (D2) |
| Buyer vs creator | Renewal game: subscribe, fetch every key, cancel | By design: fetched keys stay (the honest limit). The key servers' per-buyer rate limit slows a bulk fetch | A subscriber can take everything in one month's price. Accepted |
| Buyer vs creator | Cancel and revoke the allowance right after the keeper's call is mined | The pull is atomic; one month is already paid | No refund |
| Buyer vs creator | Calls `renew` on someone else early to cause a charge | At most one pull per cycle, only in the window, only the subscriber's own allowance and own `maxPrice` | A stranger can cause the month's payment a few days early |
| Keeper vs subscriber | A keeper tries to pull more than once or above the cap | `paid_until` moves 30 days each time; the window check blocks a second pull; `maxPrice` caps the amount | None |
| Operator vs buyer | Withholds a key from someone who paid | 2 of 3 servers (or the creator's chosen threshold): one refusing is not enough | Nothing punishes a refusing operator yet (the bond contract is not built); the buyer has paid and cannot get a refund |
| Operator vs creator | Releases keys to non-payers | Thresholds; servers read the chain | t colluding servers can open every item (SEAL-SPIKE.md Risks); not new, not fixed here |
| Anyone | Front-runs a gift (buys it first, or sends the recipient the same item) | The gift reverts `AlreadyOwned` and nothing is taken | A mistyped address, or an address that cannot sign, loses the gift for good; the app shows the name and short address and warns about contracts |
| Anyone | Fee rounding / dust | Parts rounded down; creator gets the remainder; a 0.10 minimum price keeps every part positive; the vector table of 3.3 (4,000,001 and 100,001) fails if the dust goes elsewhere | At most 3 smallest units per sale go to the creator, not the platform |
| Token or recipient | Reentrancy through the dollar token or a payout recipient | Buy path has no outgoing transfer; one reentrancy lock; effects before calls | A token with transfer hooks that is not the platform's dollar is rejected (`WrongDollar`) |
| Anyone | Funds stuck | `claim` into a pot that holds nobody or under 1 dollar reverts and keeps everything accrued; the seller can switch to an address (7 days); bucket funds with no sink sit safely | Dollars sent straight to the contract (not through a buy) have no way out; operators' parts wait for a sink |
| Platform owner | Changes the split or points a sink at itself | Split changes need 14 days' public notice, never apply to past sales, and are capped (total 20%); a buyer's `maxCutBps` stops a sale at a higher cut | The sink address is trusted until operator contracts exist |
| Platform owner | Pauses sales to hurt a creator | Pause never touches `hasAccess`, `claim`, `cancel`; the renewal window's late edge moves to the unpause time plus 7 days, so no subscription ends because of a pause | A long pause stops new revenue, and a month that ran out during it ends its access at `paid_until` |
| Pair signer vs the other signer | One signer sets the forever pass to 0.10 and buys it from many addresses, or flags every item free | Lowering, `free` and new offers by one signer wait 14 days and either signer can cancel (3.8) | A Pair-run project cannot cut a price quickly; the choice is O2 |
| Old runner vs new runner | The old runner's payout address keeps being paid after a hand-over | The address counts only in the seat that set it (3.8): after `takeSeat`, `claim` pays the pot | The new runner waits 7 days to set an address; sales meanwhile go to the pot |
| Wrong plan | Selling for a plan you do not run, or a non-pot plan | Seller must be the plan's Treasury runner (or a verified Pair signer); unknown plans answer no | A person with no project cannot sell (decision O9) |
| Chain delay | A buyer pays and the key servers (at their read block: `safe`, or a block a set number of seconds old) say no | The existing "confirming" state and retry; in delay mode the answer carries its own wait (the delay plus 2 s, at most 90 s) | A minute or two of waiting on `safe`; about the delay in delay mode (built, tested on anvil only); on a real chain unmeasured |
| Sharing | A person shares their account key, or a viewer leaks a fetched key | None possible | Said on the page; not claimed away |

---

## 8. Decisions for the owner, and what is not decided

### 8.1 Open decisions (short, each with a recommendation)

| # | Question | Recommendation |
|---|---|---|
| O1 | Default split (creator side 90, Creaton 5, key keepers 2, storage keepers 3), with the key and storage parts at 0 at launch (creator side 95) | Accept as the defaults; change before real money |
| O2 | A Pair-run project (two signers): may one signer set prices? Scenario: in a dispute signer B sets the "forever" pass to 0.10 and buys it from many addresses; sold passes cannot be revoked | **A.** One signer acts at once only in the safe direction (raise a price, not for sale, switch an offer off); a price cut, `free` or a new offer waits 14 days and either signer can cancel it; never the payout address. (B. Both signers must confirm each change inside `AccessSales`: safest, more contract. C. A Pair-run project cannot sell until it hands the seat to one address: smallest contract.) |
| O3 | Where the creator side goes: **into the project's pot** (backers share in it; the team draws at most 0.20% of the pot a day), or **to an address** (cash at once, no backer share). The "90%" headline is true for the project, and true for the creator only on the second route. Example from section 1: 100 subscribers at 8.00 is 760.00 at launch; by day 30 the pot route has let the team draw at most about 25 of it, the address route has paid all 760.00 on day 0 | Pot by default, because backers fund the project and share in its sales. A solo runner may choose an address, with 7 days' notice, shown on the project page, and the address counts only for the runner who set it. Do not accept the 90% headline for creators until this is chosen |
| O4 | Who renews subscriptions when the person is away, and who sends creators' earnings (`claim`) | Creaton runs a free keeper program that renews and claims; the app also renews on open and claims when the creator opens Earnings. No reward in the contract (BACKING-HISTORY.md says the same of the check-in keeper) |
| O5 | Does a lapsed subscriber keep posts published while they were paid up? | No in version 1 (keys already fetched stay on their devices). A later version could record paid spans |
| O6 | Subscription price rise: 14 days' notice, and each subscriber's cap defaults to the price they saw. Consequence: a subscriber who does not open the app in the 14 days is not renewed at the higher price and loses access at the end of the paid month | Yes; the app announces it in-app only (no push channel exists) and the Selling card says so |
| O7 | Minimum price 0.10 dollar; pass window 365 days; subscription 30 days; gift prepay at most 12 months | Yes; all are constants to set before deployment |
| O8 | The operators' parts (key keepers 2%, storage keepers 3%) before their networks exist | **Set them to 0 at launch** (creator side 95%); the contract refuses a non-zero part with no sink; the owner sets a sink first and then raises the part with 14 days' notice. Nothing is held for people who cannot claim it and the buy sheet promises operators nothing. (The alternative, keeping 5% in the contract with copy "held, not paid out yet", is possible but locks money behind one key's trust) |
| O9 | A person with no project: may they sell? | Not in version 1: a plan is a pot project, and a one-person project is allowed. Decide whether a lighter "person plan" is wanted |
| O10 | Seal future posts as items, and keep period keys for lives | Yes. Posts are items; a live is time-bound and keeps the monthly key |
| O11 | One wallet confirm per post for publishing | Accept for the test network; look at sponsored transactions before real users |
| O12 | The dollar | Play dollar on the test network (STORAGE-PRIVATE-AND-PAY.md 7.24); a real stablecoin and chain need counsel, review and audit first |
| O13 | Who pays to keep bought videos stored? A buyer owns the right to open a post, but nothing obliges the creator or a storage provider to keep the video | **Not decided.** Options: the creator keeps it (their storage), a share of each sale pays storage keepers once that network exists, or buyers are told plainly that a post may go away. At launch the buy sheet says the limit |
| O14 | First launch shape: the whole contract (steps 2 to 7) with screens in two goes, or a smaller contract first | The whole contract: about 22 working days on three agents (section 6). A smaller slice is about 7.5 contract days but every later feature is a new contract and a re-seal |
| O15 | Who runs the first three key servers, the renewal keeper and the deploy key for the test network, and how many must agree (2 of 3 is the test shape) | **Open** (SEAL-SPIKE.md Risks, item 7). Recommendation: Creaton runs all three for the test network and says so on the page; real operators come with the key network |

### 8.2 What is NOT decided

- Per-second or per-megabyte pricing, and a payment channel for them: STORAGE-PRIVATE-AND-PAY.md 7.19 to 7.24 stay exactly
  as written. This design adds nothing metered.
- A real stablecoin, a real chain, fiat, and who pays transaction fees.
- How operators' parts are divided among operators, and the key network and storage network pay-in contracts.
- Refunds, charge-backs and disputes (D2 says none; the tax and legal side is a flagged unknown, as elsewhere).
- Version 2 numbering of items (3.10), and an on-chain record of paid spans (O5).
- An `item` kind in the key backup (`key-box`, key archive): they hold period keys by plan and period today, in strictly
  falling order, and an item has no such order. A former runner who hands over the seat loses the seller row (2.2) and needs
  such a backup; it is not designed.
- Whether the creator or the storage providers keep a bought video online (O13).
- Who hosts the key servers and the keeper (O15), and the first deployed address.
- Resales and transfers: none, by design (D5); a person who loses their wallet loses their purchases.
- Whether the platform keeper should be paid.

### 8.3 Where this design meets the existing code (differences to fix)

| # | Finding | Effect |
|---|---|---|
| F1 | `SealNetwork.access` in `seal-unlock.ts` is one address; the desk checks the header's namespace against it | The desk must take a list (step 9). Without it content sealed for the new contract cannot be opened beside old content |
| F2 | The stand-in desks (`box-record.ts`, `isAccountPlan`) name a plan by the creator's account key (64 hex), while `SealDesk` and PlanAccess name it by the pot key (also 64 hex) | The two namings look the same and mean different things. New code must use the pot key everywhere; stand-in desks are retired |
| F3 | A Pair (two-signer runner) can call only the Treasury or the Launcher | A Pair-run project already cannot call `PlanAccess.setTerms`; the sales contract needs a signer exception with a delay on anything that gives value away (3.8, O2) |
| F4 | `Treasury.addRevenue` needs at least 1 dollar and refuses a pot with no holders; the pot releases revenue over one time unit, **the money belongs to the pot's holders pro rata**, and the runner's allowance rate is at most 0.20% a day | Claims can wait; the creator side is not the creator's cash on the default route; read O3 and section 1 |
| F5 | The key server has no cross-origin headers, and a JSON POST needs an OPTIONS preflight answer too | Step 0 (a new `tower-http` dependency through `deny.toml`); the buy flow cannot work in a browser without it |
| F6 | `_ci-contracts.yml` did not know `contracts/seal` | A new contract with no CI is a skipped test. **Fixed in step 7:** job `forge-seal` (fmt check, build, test), its result in the `Contracts` check, and the shared vectors in the `contracts` path filter |
| F7 | `video-access.ts` allows `scope: "period"` only; `isPeriod` allows up to 4,294,967,295 | Add `scope: "item"` (the reserved value) and refuse the top bit for period blocks in new code (2.5) |
| F8 | STORAGE-PRIVATE-AND-PAY.md 5.2 plans a subscription contract that records a **reading key** for the "box desk", and decision 5 says Creaton's fee is "not set" | This design uses the key servers, not boxes, and sets a default; that note's section 5.2 and 7.5 need a pointer to this one |
| F9 | The earlier port PR (pin-encrypt, `CreabuzzPaywall.sol`) had creator-only `grant`, a per-post `accessCount` and a fixed immutable fee | Reused: `maxPrice` guard and `to` recipient. Not reused: `grant` (no backdoor), `accessCount` (a record is not a head count) |
| F10 | `PlanAccess` says "no owner, no upgrade, moves no money" | Kept true: the new contract is where an owner and money live, on purpose |
| F11 | The task asked for the copy pattern in `web/`; `auction-copy.ts` lives in `packages/creaton-core/src/launchpad/` | The new copy module goes in core, the same way |

---

<details>
<summary>Technical details</summary>

### A. The content id

```
id (36 bytes) = plan (32) || tail (4, big endian)
tail & 0x80000000 == 0  ->  period kind, p = tail            (0 .. 2^31 - 1)
tail & 0x80000000 != 0  ->  item kind,   n = tail & 0x7fffffff
itemId(plan, n)  = abi.encodePacked(plan, uint32(0x80000000 | n))   // n < 2^31
periodId(plan, p) = abi.encodePacked(plan, uint32(p))              // p < 2^31, as PlanAccess.contentId
seal identity    = namespace || id,  namespace = keccak256(abi.encode(uint256 chainId, address accessContract))
```

JavaScript: `itemContentId(plan: Uint8Array, n: number): Uint8Array` calls `planContentId(plan, 0x80000000 + n)`
after checking `0 <= n < 2^31`; `contentKind(id): "period" | "item"`; `splitContentId` is unchanged and still returns the raw
4-byte number as `period`. Hex examples for the fixture `test-fixtures/access-ids.json`:

| Plan | Kind | Number | Id |
|---|---|---|---|
| `42..42` (32 bytes) | period | 3 | `42..42 00000003` (the existing vector) |
| `42..42` | item | 0 | `42..42 80000000` |
| `42..42` | item | 7 | `42..42 80000007` |
| `42..42` | item | 2,147,483,647 | `42..42 ffffffff` |

The access block for an item video: `scope: "item"`, `plan`, `item` (the number), `videoId`, `wrappedKey`, `clearSegments`,
`slots`; the key desk's `KeyRequest.period` carries `0x80000000 + item`. An old player reading `scope: "item"` refuses the
whole list.

### B. `hasAccess` in code order

```
hasAccess(user, id):
  if id.length != 36 or user == 0: return false
  plan = id[0:32]; tail = uint32(id[32:36])
  p = try launcher.projectByKey(plan) else return false        // unknown plan
  if treasury(p).quote() != quote: return false
  if tail & 0x80000000:                                        // item kind
      n = tail & 0x7fffffff
      if n >= itemCount[plan]: return false
      it = items[plan][n]
      if it.free: return true
      if owned(plan, user, n): return true
      if passCovers(plan, user, it.publishedAt): return true
      if subs[plan][user].paidUntil > now: return true
      if it.backersFree:
          k = (it.publishedAt - p.launchedAt) / planAccess.periodSeconds()
          if planAccess.hasAccess(user, plan || uint32(k)): return true
      return isSeller(p, user)                                   // reason 6
  else:                                                        // period kind
      cur = (now - p.launchedAt) / periodSeconds (clamped to uint32)
      if tail > cur: return false
      if subs[plan][user].paidUntil > now: return true
      if passCoversPeriod(plan, user, p.launchedAt + tail * periodSeconds): return true
      if !terms[plan].periodBackersOff && planAccess.hasAccess(user, id): return true   // unwritten = on
      return isSeller(p, user)                                   // reason 6

isSeller(p, user): r = treasury(p).runner(); return user == r or (r is a Pair and user is one of its two signers)

passCovers(plan, user, t):  a = passes[plan][user]
  a.forever != 0 or (a.year != 0 and t <= a.year + 365 days) or (a.soFar != 0 and t <= a.soFar)
```

External calls are wrapped like PlanAccess's `_plan` (try and catch to false). `why(user, id)` runs the same code and returns
the reason code (0 none, 1 free, 2 bought, 3 pass, 4 subscription, 5 backing, 6 seller or team); `hasAccess = why != 0`.

Buying rules in code order (the same function serves `buyItem` and `giftMonths`):

```
buyItem(plan, n, to, maxPrice, maxCutBps):
  if it.free or owned(plan, to, n) or passCovers(plan, to, it.publishedAt): revert AlreadyOwned   // not subscription, not backing
buyPass(plan, scope, to, ...):
  if passes[plan][to].forever != 0: revert AlreadyOwned
  last = items[plan][itemCount-1].publishedAt                         // 0 if no items
  SoFar:        require last > a.soFar            else AlreadyOwned   // first buy: a.soFar == 0
  SoFarPlusYear: require last > a.year + 365 days else AlreadyOwned   // first buy: a.year == 0
subscribe(plan, maxPrice, maxCutBps):
  base = max(subs.paidUntil, now); end = base + 30 days; require end <= now + 365 days (TooFarAhead)
  pull price; subs.paidUntil = end; subs.renewing = true; subs.maxPrice = maxPrice
resume(plan, maxPrice):  require paidUntil > now and not renewing; renewing = true; maxPrice = maxPrice   // no pull
renew(plan, who):
  window = [paidUntil - 3 days, max(paidUntil + 7 days, unpausedAt + 7 days)]; require renewing and now in window
  pull min-checked price; subs.paidUntil = max(paidUntil, now) + 30 days
giftMonths(plan, to, months, maxPricePerMonth, maxCutBps):
  require 1 <= months <= 12 and effectivePrice <= maxPricePerMonth; pull months * effectivePrice
  end = max(paidUntil, now) + months * 30 days; require end <= now + 365 days; subs.paidUntil = end   // renewing and maxPrice untouched
setSubscription(plan, price):
  if price > effective: pending = price; pendingAt = now + 14 days        // always reset
  else:                 subPrice = price; pending = 0; pendingAt = 0
effective = (pending != 0 and pendingAt <= now) ? pending : subPrice
claim(plan):
  to = payout.to; if to == 0 or payout.setBy != runner() or payout.setSeat != treasury.agentEpoch(): to = the pot
```

### C. Interface sketch

```solidity
contract AccessSales {
    // constants
    uint256 constant CONTENT_ID_LENGTH = 36;     uint32 constant ITEM_BIT = 0x80000000;
    uint64  constant SUB_PERIOD = 30 days;       uint64 constant RENEW_EARLY = 3 days;   uint64 constant RENEW_LATE = 7 days;
    uint64  constant PASS_WINDOW = 365 days;     uint64 constant PRICE_NOTICE = 14 days;
    uint64  constant SPLIT_NOTICE = 14 days;     uint64 constant PAYOUT_NOTICE = 7 days;
    uint64  constant MIN_PRICE = 100_000;        uint64 constant MAX_PRICE = 1_000_000_000_000;
    uint16  constant MAX_PART_BPS = 1_000;       uint16 constant MAX_CUT_BPS = 2_000;
    uint256 constant MAX_BATCH = 50;             uint256 constant MAX_GIFT_MONTHS = 12;
    enum Scope { SoFar, SoFarPlusYear, Forever }
    enum Bucket { Platform, Key, Storage }

    struct Split   { uint16 platformBps; uint16 keyBps; uint16 storageBps; }
    struct ItemIn  { uint64 price; uint8 flags; }                  // flags: 1 free, 2 backersFree, 4 notForSale

    constructor(ILauncherPlans launcher, PlanAccess planAccess, address owner, Split memory split);

    // rule
    function hasAccess(address user, bytes calldata id) external view returns (bool);
    function why(address user, bytes calldata id) external view returns (uint8);
    function sealNamespace() external view returns (bytes32);
    function itemId(bytes32 plan, uint32 n) external pure returns (bytes memory);

    // seller
    function publishItem(bytes32 plan, uint32 expectedNumber, uint64 price, uint8 flags) external returns (uint32 n);
    function publishItems(bytes32 plan, uint32 expectedFirst, ItemIn[] calldata items) external returns (uint32 first);
    function setItem(bytes32 plan, uint32 n, uint64 price, uint8 flags) external;
    function setPassPrices(bytes32 plan, uint64 soFar, uint64 soFarPlusYear, uint64 forever) external;
    function setSubscription(bytes32 plan, uint64 monthlyPrice) external;
    function setPeriodBackersFree(bytes32 plan, bool on) external;   // writes periodBackersOff = !on
    function cancelPending(bytes32 plan) external;                   // a Pair signer cancels a queued change (3.8)
    function proposePayout(bytes32 plan, address to) external;       // address(0) = the project's pot; runner only
    function applyPayout(bytes32 plan) external;                     // records setBy = runner(), setSeat = agentEpoch()

    // buyer
    function buyItem(bytes32 plan, uint32 n, address to, uint256 maxPrice, uint16 maxCutBps) external;
    function buyPass(bytes32 plan, Scope scope, address to, uint256 maxPrice, uint16 maxCutBps) external;
    function subscribe(bytes32 plan, uint256 maxPrice, uint16 maxCutBps) external;   // base = later of paidUntil and now; never shortens
    function resume(bytes32 plan, uint64 maxPrice) external;                         // renewal back on, no payment, while paid
    function giftMonths(bytes32 plan, address to, uint8 months, uint256 maxPricePerMonth, uint16 maxCutBps) external;
    function setMaxPrice(bytes32 plan, uint64 maxPrice) external;
    function cancel(bytes32 plan) external;

    // anyone
    function renew(bytes32 plan, address subscriber) external;
    function claim(bytes32 plan) external returns (uint256 paid);
    function sweep(Bucket bucket) external returns (uint256 paid);

    // owner
    function proposeSplit(Split calldata next) external;   function applySplit() external;
    function proposeSink(Bucket b, address sink) external; function applySink(Bucket b) external;
    function pause() external;  function unpause() external;
    function transferOwner(address next) external;         function acceptOwner() external;

    // reads
    function itemOf(bytes32 plan, uint32 n) external view returns (uint64 publishedAt, uint64 price, uint8 flags);
    function itemCount(bytes32 plan) external view returns (uint32);
    function owns(bytes32 plan, address user, uint32 n) external view returns (bool);
    function passOf(bytes32 plan, address user) external view returns (uint64 soFarAt, uint64 yearAt, uint64 foreverAt);
    function subscriptionOf(bytes32 plan, address user) external view returns (uint64 paidUntil, uint64 maxPrice, bool renewing);
    function effectivePrice(bytes32 plan) external view returns (uint64 price, uint64 pending, uint64 pendingAt);
    function renewable(bytes32 plan, address subscriber) external view returns (bool ok, uint8 reason);
    function payoutOf(bytes32 plan) external view returns (address to, address setBy, bool counts);   // counts: seat still the same
    function splitOf(uint256 price) external view returns (uint256 creator, uint256 platform, uint256 key, uint256 storageKeepers);
    function currentSplit() external view returns (Split memory split, Split memory pending, uint64 pendingAt);
}
```

`splitOf` and the buy functions share one internal function; the Solidity test and `access-split.ts` read the same JSON
vectors (price, expected four parts).

### D. Storage layout (one slot each unless said)

| Name | Type | Notes |
|---|---|---|
| `launcher`, `planAccess`, `quote` | immutable | Set at deployment; `quote` from `launcher.platform()` |
| `owner`, `pendingOwner`, `paused`, `unpausedAt` | slots | `unpausedAt` (time of the last unpause) moves the late edge of the renewal window (3.9) |
| `split`, `pendingSplit`, `pendingSplitAt` | one slot | Three `uint16` plus a pending set and a time |
| `sink[3]`, `pendingSink[3]`, `pendingSinkAt[3]` | slots | |
| `pools` | `uint80 platform, uint80 key, uint80 storage` | One slot: the three operator buckets |
| `terms[plan]` | `subPrice u64, subPending u64, subPendingAt u64, soFar u64`; `year u64, forever u64, periodBackersOff bool` | Two slots. **`periodBackersOff` is stored as the inverse** (zero means backers are on), so a plan nobody wrote anything for behaves as today; `setPeriodBackersFree(on)` writes `!on` |
| `payout[plan]` | `address to; uint64 pendingAt`; `address pendingTo`; `address setBy; uint64 setSeat` | Three slots; `setBy` and `setSeat` (the Treasury's `agentEpoch`) are written by `applyPayout`; `claim` honours `to` only while both still match |
| `queued[plan]` | A queued Pair change: kind, new value, `effectiveAt` | Only for Pair-run plans (3.8); `cancelPending` clears it |
| `owed[plan]` | `uint128` | The creator's accrual |
| `itemCount[plan]` | `uint32` | |
| `items[plan][n]` | `uint64 publishedAt, uint64 price, uint8 flags` | One slot per item |
| `owned[plan][user][n >> 8]` | `uint256` bitmap | The same pattern as PlanAccess's record |
| `passes[plan][user]` | `uint64 soFarAt, uint64 yearAt, uint64 foreverAt` | One slot |
| `subs[plan][user]` | `uint64 paidUntil, uint64 maxPrice, bool renewing` | One slot |

A transient slot holds the reentrancy lock.

### E. Events (indexed fields in brackets)

`ItemPublished(plan[i], number[i], price, flags, publishedAt)`, `ItemChanged(plan[i], number[i], price, flags)`,
`PassPricesSet(plan[i], soFar, soFarPlusYear, forever)`, `SubscriptionPriceSet(plan[i], price, pending, effectiveAt)`,
`ItemBought(plan[i], to[i], payer[i], number, price)`, `PassBought(plan[i], to[i], payer[i], scope, price, at)`,
`Subscribed(plan[i], subscriber[i], paidUntil, price, maxPrice)`, `Renewed(plan[i], subscriber[i], by[i], paidUntil, price)`,
`Gifted(plan[i], to[i], payer[i], months, paidUntil, price)`, `Cancelled(plan[i], subscriber[i], paidUntil)`,
`MaxPriceSet(plan[i], subscriber[i], maxPrice)`, `Claimed(plan[i], to[i], amount, intoPot)`, `Swept(bucket[i], sink[i], amount)`, `Resumed(plan[i], subscriber[i], maxPrice)`, `ChangeQueued(plan[i], kind, effectiveAt)`,
`ChangeCancelled(plan[i], by[i])`, and the owner's `SplitProposed`, `SplitApplied`, `SinkProposed`, `SinkApplied`,
`PayoutProposed`, `PayoutApplied(plan[i], to, setBy, setSeat)`, `Paused`, `Unpaused`, `OwnerProposed`, `OwnerChanged`.
Buys index the **recipient**, so a library is one filtered read. (Full list: `ItemPublished`, `ItemChanged`, `PassPricesSet`,
`SubscriptionPriceSet`, `ItemBought`, `PassBought`, `Subscribed`, `Renewed`, `Gifted`, `Cancelled`, `MaxPriceSet`, `Claimed`,
`Swept`, and those above.)

### F. Key server and app wiring

- Key server: `CREABUZZ_KS_PAYWALLS=<PlanAccess>,<AccessSales>`, `CREABUZZ_KS_BLOCK_TAG=safe`, access cache off (a
  subscription ends). One code change, the CORS layer (step 0); the allowed origins are configuration.
- App build settings (as `plan-access-settings.ts` does for the adapter): `VITE_CREATON_ACCESS_SALES` and
  `VITE_CREATON_ACCESS_SALES_FROM_BLOCK` (where a read of its log starts, for the library).
- The deploy fixture (`DeploySpike.s.sol`, step 7) adds the contract after PlanAccess and writes `sales`, `salesBlock` (where a
  reader of its log starts: the block the script began at, a lower bound like `block`) and `salesOwner` beside `access` into
  `deployments/seal-spike-<chainid>.json` (or the file named by `FIXTURE_FILE`). The owner is `SALES_OWNER`, default founder A.
  The split is 5% to Creaton, nothing to key and storage keepers, no sinks (as step 6 says for the launch).

### G. Files this design would add or change

| Where | Change |
|---|---|
| `contracts/seal/src/AccessSales.sol`, `test/AccessSales.t.sol`, `script/DeploySpike.s.sol` | New contract, tests, fixture |
| `contracts/seal/test/AccessSalesGas.t.sol`, `DeploySpike.t.sol`, `AccessSalesAbiReader.sol`, `foundry.toml`; `_ci-contracts.yml`, `ci.yml`, `Justfile` | Step 7: gas pins, deploy test, CI |
| `packages/creaton-core/test-fixtures/access-ids.json`, `access-split.json` | New shared vectors |
| `packages/creaton-core/src/storage/access-ids.ts`, `access-read.ts`, `access-split.ts`, `access-copy.ts`, `access-sales-abi.generated.ts` | New |
| `packages/creaton-core/src/storage/seal-unlock.ts`, `seal-math.ts`, `key-desk.ts`, `video-access.ts` | Small edits (list of contracts, kinds, a refusal, scope "item") |
| `crates/creabuzz-key-server/src/lib.rs` | CORS layer (step 0) only |
| `scripts/access-keeper.mjs`, `access-keeper-lib.mjs`, `access-sales-proof.mjs` | New |
| `web/src/features/access/` | New feature folder |
| `web/src/features/pot/ui/OpenToBackersCard.tsx`, `web/src/features/video/ui/PrivateChoice.tsx`, `PrivateNote.tsx`, `lib/private-copy.ts`, `lib/lock-state.ts` | Edits |

### H. Not tried

This section described the design before it was built. Since then (steps 1 to 7) the contract is compiled and tested, its size
(23,720 bytes), its gas (3.12) and the cost of `Treasury.addRevenue` inside a claim (about 212,000 for a claim into a busy
pot) are measured. **Still unmeasured:** the safe-block delay on a real chain, and the gas with a real dollar (a proxy with a
block list) instead of the test network's.

### I. Which files to extend, screen by screen

| Need | Extend | New |
|---|---|---|
| Creator prices, edit a post, earnings, sell older posts | `web/src/features/pot/ui/OpenToBackersCard.tsx`, `web/src/features/video/ui/PrivateChoice.tsx`, `web/src/features/video/lib/private-choice.ts` | `web/src/features/access/ui/SellingCard.tsx`, `ui/PriceDialog.tsx`, `ui/EditPostDialog.tsx`, `ui/EarningsCard.tsx`, `ui/SellOlderPosts.tsx`, `lib/selling-view.ts` |
| Buy sheet | `web/src/features/video/ui/PrivateNote.tsx`, `lib/private-copy.ts`, `lib/lock-state.ts`, `web/src/features/pot/ui/PotDialog.tsx` (shared wallet step) | `web/src/features/access/ui/BuySheet.tsx`, `ui/GiftDialog.tsx`, `lib/buy-view.ts` |
| Wallet and network | `web/src/features/pot/lib/pot-sender.ts`, `use-pot-send.ts`, `lib/plan-access-network.ts` | `web/src/features/access/lib/access-network.ts` (the sales address from the build, as `plan-access-settings.ts` does for the adapter) |
| Library, subscription, saved header | None | `web/src/features/access/ui/Library.tsx`, `ui/SubscriptionCard.tsx`, `lib/header-library.ts` (saves the header on "Unlocked") |
| Core | `packages/creaton-core/src/storage/seal-unlock.ts` (list of contracts), `seal-math.ts`, `key-desk.ts` (a "needs a purchase" refusal carrying the price), `video-access.ts` (scope "item") | `access-ids.ts`, `access-read.ts`, `access-split.ts`, `access-copy.ts`, `access-sales-abi.generated.ts` (made by `scripts/seal-app-abi.mjs`) |
| Live | `web/src/features/video/ui/LiveBackers.tsx`, `lib/live-backers-copy.ts` | Nothing: lives stay period-kind; subscribers and pass holders see "Backers only" replaced by the same buy sheet |


### J. The content id: layout and the options that were rejected

| Bytes | Content | Meaning |
|---|---|---|
| 0 to 31 | The plan key | The pot's `Launcher.keyOf(founder, projectId)`, as today |
| 32 to 35, top bit 0 | A number `p` from 0 to 2,147,483,647 | **Period kind**: the plan's period `p`, as today |
| 32 to 35, top bit 1 | `0x80000000 + n`, `n` from 0 to 2,147,483,647 | **Item kind**: the plan's item number `n` |


Examples (plan key written `AA..AA`): period 3 is `AA..AA 00000003`; item 7 is `AA..AA 80000007`. A period number at or above 2^31 is about 176 million years of
30-day months, so no real plan uses one; the tests that touch such numbers do so for arithmetic edges only (listed in 2.5).

Why not the other layouts:

| Option | Layout | What breaks | Verdict |
|---|---|---|---|
| A: reserved bit (chosen) | 36 bytes, top bit of the tail | Nothing: key server, header, signing text, parsers, vectors unchanged | Chosen |
| B: kind byte | 37 bytes (kind byte first or last) | `CONTENT_ID_LENGTH = 36` in Rust and JavaScript, the key server's fixed `[u8; 36]` arrays, every sealed header, the share request signing text, `seal-vectors.json`, PlanAccess's length check | Rejected: a new key-server release and new vectors for no gain |
| C: item hash | 32-byte hash of (plan, item) + 4 zero bytes | The contract cannot find the plan from a hash without a registry slot per item; the id hides what it means | Rejected: costs a storage write per item and is opaque |

### K. Errors

`UnknownPlan`, `WrongDollar`, `NotSeller`, `WrongNumber`, `PriceTooLow`, `PriceTooHigh`, `NotForSale`, `NotOffered`,
`BadScope`, `PriceAboveMax`, `CutAboveMax`, `AlreadyOwned` (a post that is free, owned, covered by a pass, or a pass that
would add nothing), `AlreadyRenewing`, `NoSubscription`, `NotRenewing`, `TooEarly`, `TooLate`, `AllowanceTooLow`,
`BalanceTooLow`, `BadMonths`, `TooFarAhead`, `TooManyItems`, `BadAddress`, `Paused`, `NothingToClaim`, `NoSink`,
`NothingPending`, `NothingQueued`, `NotYet`, `BadSplit`, `NotOwner`, `NeedsNotice` (added by step 6), `TokenMisbehaved`, `Reentrancy`. (`AlreadyActive` is gone:
`subscribe` is allowed while paid.) A test walks this list against `access-copy.ts` so a new error cannot ship without words.

</details>
