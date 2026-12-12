# Selling access: one-time buys, passes, subscriptions and backing

Status: **design only, build-ready.** Nothing in this note is built. No contract, crate, script or screen was changed or run
for it (a measurement run was going on, so nothing heavier than reading files was done; every gas figure below is a
reading-based estimate, not a measurement). Branch `pay`, from `pin`.

Reads with [SEAL-SPIKE.md](SEAL-SPIKE.md) (the key servers and the access question), [BACKING-HISTORY.md](BACKING-HISTORY.md)
(how backers keep periods), [LIVE-VIDEO.md](LIVE-VIDEO.md) (step 4, backers-only lives) and
[STORAGE-PRIVATE-AND-PAY.md](STORAGE-PRIVATE-AND-PAY.md). **Nothing here is metered**: no price per second and no price per
megabyte is designed or implied. Those questions (7.19 to 7.24 in STORAGE-PRIVATE-AND-PAY.md) stay open for the owner.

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

- Nothing in this note exists yet. Section 6 is the build order.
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
- The key servers read at the `safe` block, so every time above is the safe block's time: a new purchase waits for the
  "confirming" state the servers already have; access ends a little late, never early.

### 2.3 How the key server and the desk decide

| Piece | What it does | What changes |
|---|---|---|
| Key server (`creabuzz-key-server`) | Checks the signed request, then calls `hasAccess(user, id)` on the contract the request names, at the `safe` block; releases its share only if every id is true | **One code change: CORS (step 0)**, so a browser may call it. The access logic is untouched. `CREABUZZ_KS_PAYWALLS` is already a list: add the new contract's address next to PlanAccess. A server serves both |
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
the paywall and an upgrade is a new paywall (section 3.10). **Risk to check early:** size. A rough count is 700 to 900
lines; the 24,576-byte deployment limit is not measured. If it does not fit, move the owner functions (split, sinks, pause)
into a library, not into a second paywall.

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
| Cost | One transaction per post, about 75,000 to 95,000 gas (estimate); a batch of 10 is about 300,000 | No transaction, but the posting step above makes it the same or more |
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

**Grace period decision: none for access, 7 days for renewing.** Access ends exactly at `paid_until` (the safe block's
clock makes it a minute or two late at most). The 7 days exist so that a keeper that was down can still renew, and the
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
| Anyone | `renew`, `claim`, `sweep` | Keepers, the app |
| Owner | `proposeSplit`, `applySplit`, `proposeSink`, `applySink`, `pause`, `unpause`, `transferOwner`, `acceptOwner` | Platform key |

The full list of events and errors is in the Technical details (sections E and K). Buys index the **recipient**, so a
library is one filtered read, and the app and keepers need no database.

### 3.12 Gas: estimates from reading the code

**These are estimates, not measurements** (nothing could be run), and they are **lower bounds**: they were re-derived from
the pseudocode in the Technical details (section B), which reads more than the first version of this table counted. They
count 21,000 base, 22,100 for a new storage slot, about 5,000 for changing a used one, 2,100 for a first read, about 15,000
for one `Launcher.projectByKey` read (six words, cold), about 5,000 for the Treasury `quote()` call, about 5,000 for each
balance or allowance read, about 30,000 to 50,000 for a token `transferFrom`. **The step 7 ceilings are set from
measurement, not from these figures.**

| Call | Estimated gas | What dominates |
|---|---|---|
| `publishItem` | 75,000 to 95,000 | New item slot, runner check (project read plus `runner()`), counter |
| `publishItems` (10) | 290,000 to 340,000 | Ten item slots |
| `buyItem`, first in its 256-item word | 140,000 to 170,000 | Token pull, new bitmap slot, accrual, project read, `quote()`, balance and allowance reads. **The first sale ever on a plan adds 22,100** (`owed` is written from zero) |
| `buyItem`, later in the word | 115,000 to 145,000 | Same without the new slot |
| `buyPass` | 130,000 to 160,000 | New pass slot, plus the same reads |
| `subscribe` | 135,000 to 165,000 | New subscription slot, token pull, the same reads |
| `renew` | 100,000 to 125,000 | Slot update, token pull, accrual, reads |
| `giftMonths` | 135,000 to 165,000 | As `subscribe` |
| `cancel`, `setMaxPrice` | 28,000 to 35,000 | One slot update |
| `setPassPrices`, `setSubscription`, `setItem` | 30,000 to 55,000 | One or two slots |
| `claim` into the pot | 150,000 to 250,000 | `Treasury.addRevenue` (its cost was not read in detail) |
| `claim` to an address, `sweep` | 55,000 to 70,000 | One token transfer |
| `hasAccess`, item bought | at least 26,000 (likely 26,000 to 35,000) | Every path first reads the project (about 15,000) and calls `quote()` (about 5,000), then the item count, the item and the bitmap word (2,100 each). Not a cost to anyone: an `eth_call` |
| `hasAccess`, via pass | at least 28,000 (likely 28,000 to 40,000) | The bought path above, which it contains, plus the pass slot, so it is dearer than the bought row |
| `hasAccess`, via subscription | at least 30,000 | Plus the subscription slot |
| `hasAccess`, via backing | at least 40,000 (likely 50,000 to 65,000) | Plus `periodSeconds()` (about 5,000) and the PlanAccess call (20,000 cold, 5,800 warm, measured in SEAL-SPIKE.md), which reads the plan and `Shares.balanceOf` itself |
| `hasAccess`, seller | At least 35,000 | After every other row, plus the runner read and, for a Pair, its two signers |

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
| Chain delay | A buyer pays and the key servers (at the `safe` block) say no | The existing "confirming" state and retry | A minute or two of waiting; on a real chain unmeasured |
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
| F6 | `_ci-contracts.yml` does not know `contracts/seal` | A new contract with no CI is a skipped test; step 7 adds it |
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
- The deploy fixture (`DeploySpike.s.sol`) adds the contract after PlanAccess and writes both addresses into
  `deployments/seal-spike-<chainid>.json`.

### G. Files this design would add or change

| Where | Change |
|---|---|
| `contracts/seal/src/AccessSales.sol`, `test/AccessSales.t.sol`, `script/DeploySpike.s.sol` | New contract, tests, fixture |
| `packages/creaton-core/test-fixtures/access-ids.json`, `access-split.json` | New shared vectors |
| `packages/creaton-core/src/storage/access-ids.ts`, `access-read.ts`, `access-split.ts`, `access-copy.ts`, `access-sales-abi.generated.ts` | New |
| `packages/creaton-core/src/storage/seal-unlock.ts`, `seal-math.ts`, `key-desk.ts`, `video-access.ts` | Small edits (list of contracts, kinds, a refusal, scope "item") |
| `crates/creabuzz-key-server/src/lib.rs` | CORS layer (step 0) only |
| `scripts/access-keeper.mjs`, `access-keeper-lib.mjs`, `access-sales-proof.mjs` | New |
| `web/src/features/access/` | New feature folder |
| `web/src/features/pot/ui/OpenToBackersCard.tsx`, `web/src/features/video/ui/PrivateChoice.tsx`, `PrivateNote.tsx`, `lib/private-copy.ts`, `lib/lock-state.ts` | Edits |

### H. Not tried

Nothing here was run: no contract compiled, no gas measured, no test written, no key server rebuilt with CORS. The deployment size of one contract with
this interface, the cost of `Treasury.addRevenue` inside a claim, and the safe-block delay on a real chain are unmeasured.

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
`NothingPending`, `NothingQueued`, `NotYet`, `BadSplit`, `NotOwner`, `TokenMisbehaved`, `Reentrancy`. (`AlreadyActive` is gone:
`subscribe` is allowed while paid.) A test walks this list against `access-copy.ts` so a new error cannot ship without words.

</details>
