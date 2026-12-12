# Operator renewals and signed buys: the build spec for wave 3a

Status: **built in waves B1 to B3 (sections 15 to 17); sections 0 to 14 are the spec as written before the build, so where they
differ from what was built, 15 to 18 are right.** Branch `ops`, from `pin` at 9d63a3e9. Reads with [ACCESS-AND-PAYMENTS.md](ACCESS-AND-PAYMENTS.md)
(3.3 split, 3.6 subscriptions, 3.9 claiming; D1-D5 and O1-O15 hold), [ROBINHOOD-CHAIN.md](ROBINHOOD-CHAIN.md) (the chain and USDG)
and [SEAL-SPIKE.md](SEAL-SPIKE.md). Nothing here is metered, and no token, stake or slash is built: the seams are named in 12.

> **Current state (after the review-fix round, section 18).**
> - **Size:** `AccessSales` is **30,842 bytes of runtime code and 37,744 of creation code**, over the 24,576 of EIP-170 (the text of
>   section 1 below, "23,720 bytes", is the number before the build). Ethereum, Sepolia and a stock anvil refuse to deploy it. It
>   can only go where the 96 KB limit is real (Robinhood Chain, not verified by a real deploy). **Owner decision pending**
>   (Robinhood-only size, or a smaller contract); `code_size_limit = 49152` in `contracts/seal/foundry.toml` is TEMPORARY, and a
>   node and `forge script` need `--code-size-limit 49152` as well (`scripts/seal-deploy-size.mjs`). The strict EIP-170 test is kept
>   and skipped, visibly, until the owner decides.
> - **Tests:** the whole seal suite is 563 tests: 562 pass and 1 is the skipped strict-size test; `forge fmt --check` is clean;
>   `node scripts/seal-app-abi.mjs --check` passes. The core suite is 2,631 tests: 2,624 pass, 3 are skipped (artifacts not built)
>   and **4 fail** (see the open items).
> - **Open items for the lead:** (1) add `...SALES_ERROR_WORDS` (from `access-sales-error-words.ts`) to `ERROR_WORDS` in
>   `access-copy.ts`, which wave 2 also edits, so it was not touched here: it turns the 4 failing tests green (checked on a scratch
>   edit, then reverted); the wave must not merge before it is done. (2) `crates/creabuzz-key-server/tests/plan_keys.rs` also starts an anvil
>   and runs `forge script script/DeploySpike.s.sol` against it (`web/vite.config.ts` only mentions the script in a comment); it was not
>   edited (`web/` and `crates/` are off limits) and needs the same two `--code-size-limit 49152` flags or it fails on the deploy. (3) wave 3b adapts the keeper.
> - **Nothing here has touched a real chain, wallet or token.** The consolidated list of what was not tried is in 18.

**Words.** A *renewal operator* ("operator" below) is an address on a list; it is not the key-server or storage keepers of 3.3
and section 5 (their parts stay 0 at launch). Whether the two should one day be the same network is an open owner question
with a build default (13, question 1). **Owner direction, kept as the test for this spec:** no keeper reward; operators earn
because a slice of the platform's own 5% goes to the operator who pulls a renewal, so *if nobody pulls, nobody is paid*; the
choice of who goes first rotates round-robin. Creator side, key part, storage part and every cap are untouched, so no buyer's
`maxCutBps` ever moves. **Robinhood Chain** (Nitro, gas in ETH) is the launch chain, so a buyer who holds only the dollar must
be able to sign a buy that any relayer submits (section 8).

## 0. Decisions taken where the three designs disagreed (one line each)

| # | Question | Pick | Why |
|---|---|---|---|
| 1 | Where the operator percentage lives | A new one-slot `Carve` (own notice), `Split` untouched | `access-read.ts` `splitFrom` throws on a 4-field tuple, over a hundred test lines build `Split(a,b,c)`, and core files are off limits this wave |
| 2 | Where an unearned operator part goes | The platform pool (creator side never changes) | Creator gets exactly 95 on every sale; a creator gains nothing by racing operators or renewing their own fans |
| 3 | Seed of the assignment | Per-subscriber counter `renewals` (new field in the existing slot) | A pure `paidUntil` hash lets a late renewer pick the second and grind the next assignment; the counter is exact round-robin and costs no extra SSTORE |
| 4 | Slot rule | **Hard where the contract has an assignee.** With a set, `renewBps > 0` and a `pick` that answered a non-zero address, a renew in the slot by anyone except the assigned operator and the subscriber returns code 11 (`SlotReserved`) before any write. With no set, carve 0, an empty list or a failed `pick` the slot is open and nobody earns | A soft slot lets anyone (a bot, a rival, the app, the wave-2 keeper as built) renew in the first 24 hours for cents of gas: the operator earns nothing and its turn is spent, so the owner's core ask (operators earn by pulling) would not be enforced by the contract. Nothing is lost: the slot is 1 day of a 3-day early window plus a 7-day late window, the subscriber can always renew, `subscribe` is untouched. Old callers: unchanged except `renew`'s token-refusal error (5) and, only once a set exists, `SlotReserved` in the slot (no existing test has a set). The wave-2 keeper as built renews at window open, so with a set it is refused until takeover (24 h later); wave 3b adapts it |
| 5 | Set interface | `isOperator(a)` and `pick(seed)` only; weights live inside the set | No loop in `AccessSales`; a stake-weighted set swaps in without changing it |
| 6 | Set pointer | Storage, owner proposes, 14 days' notice (the sink pattern) | The swap is a stated requirement |
| 7 | Set calls | Low-level `staticcall`, 100,000 gas, 32-byte answer or "none" | A high-level `try` reverts outside the `catch` on no code or a short answer (design 1 missed this) |
| 8 | Failed pull inside a batch | `trySafeTransferFrom` (OZ 5.7 has it), item code 10 | A frozen or blocked subscriber must not block 49 others |
| 9 | Paused batch | Revert up front (`whenNotPaused`) | Paused is global; no per-item loop to say so |
| 10 | Assignment cost | `pick` called only in the slot, `isOperator` only after it | One external call per renewal |
| 11 | Activation delay of the set | 14 days (same as every owner change) | One rule everywhere; the cost is below |
| 12 | Signed buys | A separate `AccessOrders` contract that `AccessSales` creates in its constructor body (2, Deployment) | Size (section 1) and one small file to audit; the pair is bound by construction |
| 13 | Relayer fee | Parameter `relayBps`, **launch 0** | See 8.5 |
| 14 | What a permit may do inside `fill` | It is applied only when it **raises** the allowance (`p.value > allowance(buyer, sales)`) and `p.deadline <= o.deadline` | EIP-2612 sets the allowance, it does not add; the allowance to `AccessSales` is shared by every plan, so a bare `value = price` would silently starve the buyer's other renewals, and a relayer could attach an old lower permit (8.3) |
| 15 | How a buyer with no ETH stops renewals | A signed permit with `value = 0` that anyone may submit to the token (8.7). Decision: not a new order kind 5 | Zero bytes added to the size-limited contract, permissionless, and it satisfies D2 (access runs to `paidUntil`). Cost: it stops every renewal that uses this wallet's allowance, not one plan; a per-plan gasless cancel (kind 5) is a later addition (12) |
| 16 | Who applies a queued `OperatorSet` change | The owner only (`apply` is `onlyOwner`). Decision: not "anyone, then expire" | An applicable change reshuffles `seed % n` for many subscriptions at once; if anyone may pick the moment, the operator that gains can apply and then pull the subscriptions it now owns. The owner already controls `queue` and `cancel`; a lazy owner only delays a change announced 14 days ahead |
| 17 | `AccessOrders` creation | `new AccessOrders(address(this), dollar)` in the `AccessSales` constructor body; the constructor arguments do not change | Section 2, Deployment |

## 1. The size problem, first (measure before anything else)

(Written before the build; the measured end state is 30,842 bytes, see the Current state box and 15 to 16.) `AccessSales` was
**23,720 bytes of 24,576** (856 free; `AccessSales.t.sol` asserted under 24,000). Its **creation code** (initcode) now
also embeds the whole `AccessOrders` creation code (OZ `EIP712`, `ECDSA`, `SignatureChecker`, permit and `buyFor` plumbing), and
EIP-3860 caps initcode at **49,152 bytes** on Ethereum and Sepolia; today's number is not measured. Sales-side changes here
(`renewMany`, carve, set pointer, `claimEarned`, `buyFor`, assembly set calls) are **estimated at 3 to 5 KB (not measured)**:
it will not fit as is. Build in this order and run `forge build --sizes` after each step, **writing down both numbers (runtime and
`type(AccessSales).creationCode.length`) in the report after each step**:
(a) buys refactored to internals, no behaviour change; (b) carve, set pointer and the new `renew`; (c) `renewMany`, `claimEarned`;
(d) `buyFor`. Levers when over 24,576, **in this order**, each measured: 1. move `operatorFor`, `carveOf`, `earnedOf` to a
stateless lens contract (they read public state only); 2. `optimizer_runs` 200 to 20 (all gas pins then change on purpose);
3. make `operators` immutable and put the swap inside `OperatorSet` (design 3's seam); 4. **stop and ask the owner** for
Robinhood-only size (docs say 96 KB runtime and 192 KB initcode, **not deployed or tested**; set `code_size_limit` in
`foundry.toml` for tests, check what forge then allows for initcode; a raised runtime limit does not imply a raised initcode limit
on any one chain, and Sepolia and Ethereum would refuse the contract at both). Never trade a guard for bytes.

**Two named size tests**, side by side in `AccessSales.t.sol`: the runtime test keeps its rule (`<= 24,000`; if the build needs
more, raise it to the measured number rounded up to the next 100, never above 24,500) and a new
`test_creationCodeStaysUnderTheInitcodeLimit` asserts `type(AccessSales).creationCode.length <= INITCODE_TEST_LIMIT = 48,000`
(1,152 bytes under EIP-3860; the comment records the measured number). Break: add a 20 KB unused constant to `AccessOrders`
and see it red. **Not proved here:** the real limits on Robinhood Chain; check both with a real deploy or `eth_estimateGas` on the
chain before any money (12).

## 2. Parameters, storage, caps

```solidity
struct Subscription { uint64 paidUntil; uint64 maxPrice; bool renewing; uint32 renewals; } // 21 bytes, still one slot
struct Carve { uint16 renewBps; uint16 relayBps; uint16 nextRenewBps; uint16 nextRelayBps; uint64 due; } // one slot
Carve private _carve;                       // launch: renewBps 200, relayBps 0 (set after deploy; see below)
address public operators;                   // IOperatorSet; zero = none
SinkChange public pendingOperators;         // existing struct: (address sink, uint64 due)
mapping(address => uint128) private _earned;
address public immutable orders;            // AccessOrders, created in the constructor body
```

* `renewals` increments by one in `renew` and `renewMany` only (never in `subscribe`, `giftMonths`, `resume`).
  `subscriptionOf` keeps its three outputs (core decodes it strictly).
* **Both carve fields are slices of the platform part and are never added to anything:** `renewBps <= platformBps` and
  `relayBps <= platformBps`. The four writers each check the other side, so the rule holds after every state change:
  `proposeCarve` and `applyCarve` check against the platform part in force; `proposeSplit` and
  `applySplit` (`_checkSplit`) check the new `platformBps` against both carve fields in force. Violation: `BadSplit`. A pair of
  pending changes that contradict each other (carve 300 pending, split to platform 200 pending) is caught at the second apply,
  whichever goes first; the owner then replaces the one that cannot apply. Total taken never moves, so `_checkCeilings`
  and every signed `maxCutBps` stay true. A carve change waits `SPLIT_NOTICE` (14 days), owner only, newer replaces older.
* **Defaults.** Platform 500 stays. Carve **launch: `renewBps` 200, `relayBps` 0.** On a renewal where an operator earns:
  creator 95, platform 3, operator 2 (target split with key 2 and storage 3: 90 / 3 / 2 / 3 / 2). Where nobody earns it is
  today's 95 / 5. The first buy, pass, gift and `subscribe` are unchanged. The deploy has no operators and carve 0; the owner
  proposes both at deploy, they apply on day 14, and the first renewal window opens on day 27 at the earliest.
* **Deployment.** The `AccessSales` constructor arguments do not change (test code that builds it stays as is); **its body now ends
  with `orders = address(new AccessOrders(address(this), dollar))`**, where `dollar` is the value the constructor already read
  from the launcher (it equals `quote`). `AccessOrders` stores `sales` and `token` as immutables, hands name and version to OZ
  `EIP712`, and **makes no external call and reads no immutable of `AccessSales` in its constructor**: during that constructor the
  sales address has no code yet, so any `sales.quote()` there would revert the whole deploy. The deployer's nonce and so the
  `AccessSales` address are unaffected; `AccessSales`'s own CREATE nonce 1 is now taken by `orders` (anything that predicts an
  address created by `AccessSales` would break; `script/` and `test/` have no such prediction today, grep again when building).
  `DeploySpike.s.sol` adds `orders` to the deployment file and `DeploySpike.t.sol` asserts it. Test: after deploying,
  `sales.orders().code.length > 0`, `AccessOrders(orders).sales() == address(sales)`, `AccessOrders(orders).token() == sales.quote()`.
* **Arithmetic** (`price * bps / 10,000`, down): `platformFull = price*platformBps/BPS`; `op = price*bps/BPS`;
  paid out: `platform = platformFull - part` when an earner exists, else `platformFull`, where **`part = min(op, platformFull)`**.
  `op <= platformFull` already because floor is monotone and `bps <= platformBps`; the clamp costs a few bytes and means a breach
  of that rule (a future writer or a bug) can never make every renewal revert on checked arithmetic and wait 14 days for a repair:
  the four checks stay the primary guard. Creator, key and storage use today's `_divide`, so **the creator side is identical with
  or without an operator** and the dust stays with the creator. All parts add up to the price.

| Price | Creator | Platform if earned | Operator | Platform if nobody earns |
|---|---|---|---|---|
| 100,000 | 95,000 | 3,000 | 2,000 | 5,000 |
| 100,001 | 95,001 | 3,000 | 2,000 | 5,000 |
| 100,039 | 95,038 | 3,001 | 2,000 | 5,001 |
| 4,000,001 | 3,800,001 | 120,000 | 80,000 | 200,000 |
| 1,000,000,000,000 | 950,000,000,000 | 30,000,000,000 | 20,000,000,000 | 50,000,000,000 |

Launch split (500/0/0, `renewBps` 200). More rows for the shared fixture (price: creator, platform, key, storage, operator):
target split 500/200/300 with 200, 100,039: 90,037, 3,001, 2,000, 3,001, 2,000. Equal cap (`renewBps` 500), 100,039: 95,038, 0, 0,
0, 5,001. Odd value (`renewBps` 333), 100,039: 95,038, 1,670, 0, 0, 3,331. Relay carve (`relayBps` 100, a buy), 4,000,001:
3,800,001, 160,000, 0, 0, 40,000.

## 3. The operator set

```solidity
interface IOperatorSet {
    /// Whether `who` is on the list now. Must not revert.
    function isOperator(address who) external view returns (bool);
    /// The operator for `seed`, or zero when the list is empty. Must not revert and must cost under 100,000 gas.
    /// Over any `totalWeight` consecutive seeds each operator is returned exactly as often as its weight.
    function pick(uint256 seed) external view returns (address);
}
```

**In `AccessSales`.** `proposeOperators(address set)` / `applyOperators()`: owner only, `SPLIT_NOTICE`, the sink pattern
(`NothingPending`, `NotYet`); the address is zero ("none") or has code and is not `this`, not `quote` (`BadAddress`), checked at
propose and apply. Events `OperatorsProposed(set, effectiveAt)`, `OperatorsApplied(set)`.

**Calling the set** (the only way): assembly `staticcall(SET_GAS = 100_000, set, ...)` with a 32-byte output buffer; the answer
counts only if the call succeeded, `returndatasize() == 32` and (for `pick`) the top 12 bytes are zero and the value is not zero,
(for `isOperator`) the word is exactly 0 or 1 (2, or 1 with extra bytes, is "none"). Anything else, a revert, running out of gas,
no code, a 1 MB return, a set that returns a stranger: **"none", the renewal still succeeds** and the part stays with the
platform, **and the slot is open** (a failed `pick` never reserves anything). A caller who starves the call of
gas only loses their own part. `AccessSales` never reads weights, lists or counts.

**Launch implementation `contracts/seal/src/OperatorSet.sol`** (about 90 lines; OZ `Ownable2Step`, owner = the platform key):

```solidity
uint8 public constant MAX_OPERATORS = 32;  uint64 public constant DELAY = 14 days;
struct Change { bool add; uint64 due; }   mapping(address => Change) public changeOf;
address[] private _list;  mapping(address => uint256) private _slot;   // index + 1; zero = not a member
function queue(address operator, bool add) external onlyOwner;   // AlreadyMember / NotMember / BadAddress; replaces a waiting change, restarts DELAY
function cancel(address operator) external onlyOwner;           // NothingPending
function apply(address operator) external onlyOwner;             // the owner, once due: NothingPending / NotYet; re-checks membership; TooMany at 32; add = push, remove = swap and pop
function members() external view returns (address[] memory);  function isOperator(address) external view returns (bool);
function pick(uint256 seed) external view returns (address);     // _list.length == 0 ? 0 : _list[seed % length]
event ChangeQueued(address indexed operator, bool add, uint64 due);  event ChangeCancelled(address indexed operator);
event OperatorAdded(address indexed operator);  event OperatorRemoved(address indexed operator);
```

Equal weights; no immediate removal (a bad operator can only earn its slice, never touch a buyer or creator). Non-owner calls to
`queue`, `cancel` and `apply` revert with OZ's `OwnableUnauthorizedAccount(address)` before any other check. **Honest cost
of the delay:** it makes a change visible 14 days ahead, it cannot freeze every subscriber's window (windows overlap any date), and
a change reshuffles `seed % n`. **The moment of the reshuffle is the owner's, not an attacker's** (decision 16): `apply` is owner
only, so nobody can apply an add, read the new assignments and pull the subscriptions it now owns. A change that lands inside a
slot gives that slot to someone else or to nobody; the previous assignee is then refused (`SlotReserved`) for that one slot, the
takeover opens 24 hours later and the window still has 2 days, so no subscriber loses anything. A stake-weighted set later implements
`pick` by prefix sums and replaces this one through `proposeOperators`.

## 4. The assignment, the slot, and who earns

```
base = uint256(keccak256(abi.encode(plan, subscriber))) >> 32      // abi.encode = 64 bytes; the shift cannot overflow the next line
seed = base + renewals                                              // renewals read BEFORE this renewal increments it
assigned = set.pick(seed)                                           // equal weights: list[seed % n]
slot = [paidUntil - 3 days, paidUntil - 2 days)                      // half open, 86,400 s, paidUntil = the value BEFORE this renewal
inSlot  <=>  block.timestamp + TAKEOVER_BEFORE < paidUntil           // TAKEOVER_BEFORE = RENEW_EARLY - OPERATOR_SLOT = 2 days
```

A pause does not move the slot (a window that closed during a pause is all takeover). The early edge, late edge and
`unpausedAt` rule are today's, untouched. **`renewBps` is read at renew time**, inside the call that uses it: an `applyCarve`
that lands between a keeper's view call and its `renew` applies to that renew. **Decision table** (evaluated in `_renewOne`
after `_renewState` has returned 0 to 9 OK, so the 11 refusal is checked last; `S` is the subscriber; first row that matches;
the creator, key and storage parts are the same in every row):

| # | Condition | Result | Role in `Earned` |
|---|---|---|---|
| 1 | `operators == 0`, or `renewBps == 0` | open to anyone; nobody earns, platform keeps `platformFull` | none |
| 2 | in the slot, `pick(seed)` answered non-zero `A` and `msg.sender == A` | `A` earns | 1 |
| 3 | in the slot, `A` answered and `msg.sender == S` (and not `A`) | allowed; nobody earns (platform) | none |
| 4 | in the slot, `A` answered, anyone else (other operator, stranger, keeper) | **refused: code 11, `SlotReserved`, before any write** | n/a |
| 5 | in the slot, `pick` failed or answered zero (empty list, bad answer) | open to anyone; nobody earns (platform) | none |
| 6 | after the slot (takeover or late), `isOperator(msg.sender)` answered true | `msg.sender` earns | 2 |
| 7 | after the slot, anything else | allowed; nobody earns (platform) | none |

Notes. The subscriber, the creator, the platform's keeper and the app's "Renew now" are not operators, so they never earn
(a creator gains nothing by renewing fans: that is decision 2). An operator renewing its own subscription earns: it is a 2%
rebate from the platform's part and nobody else loses. **The slot cannot be griefed:** a stranger in the slot is refused, the
refusal writes nothing, so `renewals` does not move and the assigned operator's turn survives until it, the subscriber or
takeover renews. The subscriber can spend the slot by renewing themself (the platform then keeps the part); the app therefore
renews on open only from `paidUntil - 1 day` when a set is active (an app policy, ACCESS-AND-PAYMENTS.md O4 gets this note
after the build). A turn is spent by the renewal that happens, whoever pulls it: the counter counts renewals, not operator
visits, so an offline assignee loses its turn to takeover and the rotation goes on. **Wash trading cannot profit:** all parts add up to the price, so
paying a price and collecting parts of it returns at most the price (a later emission must redo this math, 12). **Known
unfairness, stated plainly:** after the slot the right is first come first served on Nitro's sequencer, so the one or two
operators with the lowest latency win most takeovers and late items; the round robin is fair in *who may go first for 24 hours*,
not in the outcome, and an offline assignee hands its fee to the fastest operator. Not fixed in 3a (13, question 2: an ordered
takeover costs a second `pick` call and about 300 bytes); the keeper report must show earnings per operator (`Earned` events by
`who`, and `earnedOf`) so the owner can see the skew. **Fallback policy for wave 3b:** the platform's own keeper and the app act only
from `paidUntil - 1 day` (for strangers the contract now enforces the slot; the keeper is a stranger), which leaves the assigned
operator the 24-hour slot and operators 24 hours of takeover. Dust: a 0.10 price yields 0.002 to an operator, likely below
gas; operators will skip it and the fallback keeper renews it, the part going to the platform. Nothing is added for that.
**Nobody renews:** nothing accrues, nothing is held, the subscription lapses as today.

**Test vectors** (plan `0xaa` x 32; hash is `keccak256(plan ++ address)` as 32-byte words, `base = hash >> 32`; index is
`(base + renewals) mod n`; sub A = `0x...00a1`, hash `0x0d567069...455666f7`; sub B = `0x...00b2`, hash `0xe444898d...81f38399`):

| renewals | 0 | 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|---|---|
| A, n = 3 | 2 | 0 | 1 | 2 | 0 | 1 | 2 |
| B, n = 3 | 0 | 1 | 2 | 0 | 1 | 2 | 0 |
| A, n = 5 | 2 | 3 | 4 | 0 | 1 | 2 | 3 |
| A, n = 32 | 5 | 6 | 7 | 8 | 9 | 10 | 11 |

Slot edges (`P` = paidUntil; a set exists, `renewBps > 0`; operator A is assigned; B is another operator; N is a stranger who is
not an operator; S is the subscriber; "refused" = code 11 and nothing written):

| now | window | A | B | N | S |
|---|---|---|---|---|---|
| P - 3d - 1 | closed | TooEarly | TooEarly | TooEarly | TooEarly |
| P - 3d | slot | earns, role 1 | refused | refused | renews, earns 0 |
| P - 2d - 1 | slot | earns, role 1 | refused | refused | renews, earns 0 |
| P - 2d | takeover | earns, role 2 | earns, role 2 | renews, earns 0 | renews, earns 0 |
| P + 7d | takeover, last second | earns | earns | renews, earns 0 | renews, earns 0 |
| P + 7d + 1 | closed | TooLate | TooLate | TooLate | TooLate |

## 5. `renew`, `renewMany`, accrual, claim, views

```solidity
struct RenewItem { bytes32 plan; address subscriber; }
uint8 public constant RENEW_TRANSFER_FAILED = 10;          // new code; 0 to 9 unchanged
uint8 public constant RENEW_RESERVED = 11;                 // new code: the slot belongs to the assigned operator (4, row 4)
uint64 public constant OPERATOR_SLOT = 1 days;  uint64 public constant TAKEOVER_BEFORE = 2 days;  uint32 internal constant SET_GAS = 100_000;
function renew(bytes32 plan, address subscriber) external lock;                                   // signature unchanged
function renewMany(RenewItem[] calldata items) external lock whenNotPaused returns (uint8[] memory results);
function claimEarned(address who) external lock returns (uint256 paid);
```

**`_renewOne(plan, subscriber) returns (uint8 code)`** is the one path: `_renewState` (view, today's order of refusals, codes 1 to 9)
then the operator decision (table in 4; it may return 11 and, when there is an assignee, calls `pick` once), then `_extend` and `renewals + 1` in memory, then the pull with `trySafeTransferFrom` and the
exact-amount check (`TokenMisbehaved` still reverts everything: dollars moved), then `_accrue`, the `_subs` write, `Renewed`
(unchanged) and `Earned`. **Every refusal returns before any write**, so a refused item leaves subs, owed, pools, earned and
balances exactly as they were. `renew` calls it and turns a non-zero code into the matching error through `_refuseRenew`;
**`_refuseRenew` has one explicit branch per code**: 1 to 8 as today, then `if (reason == RENEW_ALLOWANCE_TOO_LOW) revert
AllowanceTooLow();` `if (reason == RENEW_TRANSFER_FAILED) revert TransferFailed();` `if (reason == RENEW_RESERVED) revert
SlotReserved();` and a final `assert(false)` (unreachable; a builder's missing branch becomes a loud panic, never a readable wrong
error such as `AllowanceTooLow` for a frozen subscriber). Code 10 mapping to `TransferFailed()` is a deliberate change from the raw
token revert: **the one place an old caller sees a different result**. A grep of today's tests finds no `renew` test that expects
the token's own error (`setBlocked` is used only by the claim and buy tests, `AccessSalesMoney.t.sol` lines 804, 1154, 1172); the
builder greps the 31 `renew(` call sites once more and names any test it had to update in the report.

**`renewMany`.** Order of checks, fixed: (1) paused: `Paused` (the modifier, before anything); (2) more than `MAX_BATCH` (50) items:
`TooManyItems`; (3) empty list: returns empty; (4) per item `_renewOne`, in order. `msg.sender` is the operator for every item. A
duplicate item returns `RENEW_TOO_EARLY` the second time (the first moved `paidUntil`); an item in a reserved slot returns 11
and costs only its `pick` call. `isOperator(msg.sender)` is asked lazily at the first item that reaches row 6 of the table in 4 and
the answer (true, false or "none") is cached in memory for the rest of the batch; items refused earlier never ask. This is gas
only: the semantics are those of single calls, and a carve change cannot land inside one transaction. Per-item `Earned` events. The caller never has to know which items win.
Do not call it through a forwarder (Multicall3 would become the earner and could not claim): call `renewMany` directly.

**`_accrue(plan, price, earner, bps, role)`.** Parts as in 2; `_owed[plan]` and the key and storage pools as today;
`part = min(part, platformFull)` first; `pl.platform += platformFull - part`; `_earned[earner] += part`; `emit Earned(earner, plan, payer, part, role)` only when
`part > 0`. Buys, passes, gifts and `subscribe` pass `earner = 0`. Invariant: `balance >= Σ owed + pools + Σ earned`.

**`claimEarned(address who)`**: anyone may call, the dollars go to `who`; zero first, `_send` (exact amount), `FeesClaimed(who,
amount)`; `NothingToClaim` at zero; no minimum; allowed while paused; a recipient the token refuses blocks only its own claim.
No payout redirection (cut).

**Views.** `carveOf() returns (uint16 renewBps, uint16 relayBps, uint16 nextRenewBps, uint16 nextRelayBps, uint64 due)`;
`operatorFor(bytes32 plan, address subscriber) returns (address operator, uint64 slotEndsAt)`: `slotEndsAt = paidUntil - 2 days`
(0 with no subscription); `operator` is the address that **holds the exclusive right** under table 4: non-zero only while
`block.timestamp < slotEndsAt`, a set exists, `renewBps > 0` and `pick` answered. **Once the slot has passed it returns
`(address(0), slotEndsAt)`**, so a keeper that trusts it never waits for someone with no exclusive right. Before the slot opens it is
a prediction under today's set and carve (a queued change can still move it). Not named `assign...`: the ABI test bans that word; `renewalsOf(plan, subscriber)`;
`earnedOf(address)`; `operators`, `pendingOperators`, `orders`. `renewable(plan, subscriber)` keeps its signature and its codes 0 to 9, and now also returns 11; **it answers as if `msg.sender`
called `renew`** (an `eth_call` with `from` set to the operator; with no `from` a stranger is refused in a reserved slot, which is the
right answer for a stranger). It cannot predict code 10.
**Events:** `Earned(address indexed who, bytes32 indexed plan, address indexed payer, uint256 amount, uint8 role)` with role 1
slot, 2 takeover, 3 relayed buy; `CarveProposed(renewBps, relayBps, effectiveAt)`, `CarveApplied(renewBps, relayBps)`,
`OperatorsProposed`, `OperatorsApplied`, `FeesClaimed`. **Errors:** `TransferFailed`, `SlotReserved`, `NotOrders`; the rest reuse `BadSplit`,
`BadAddress`, `NothingPending`, `NotYet`, `NothingToClaim`, `TooManyItems`, `NotOwner`. **How keepers find work** (wave 3b): the
`Subscribed`, `Renewed` and `Gifted` events carry `paidUntil`; then `operatorFor`, `renewable` (with `from` set) and `renewalsOf`; then
`renewMany`.

## 6. Money-moving paths that change shape (old callers unchanged, except `renew`'s token-refusal error in 5 and `SlotReserved` once a set exists)

`buyItem`, `buyPass`, `subscribe` and `giftMonths` become thin wrappers over `_buyItem(payer, relayer, ...)` and siblings with
`payer = msg.sender`, `relayer = address(0)`. One new entry, `buyFor(address payer, address relayer, Purchase calldata p) external
lock whenNotPaused`, requires `msg.sender == orders` (`NotOrders`), dispatches on `p.kind` (1 item, 2 pass, 3 subscribe, 4 gift)
and pulls from `payer`, who has to have given `AccessSales` an allowance. `Purchase` and the kind constants live in a tiny shared
file `AccessOrderTypes.sol`. Events stay `ItemBought(plan, to, payer, ...)`: payer is the buyer, never the relayer.

## 7. Where the relayed part comes from

On a `buyFor` with `relayer != 0` and `relayBps > 0` the relayer earns `price * relayBps / BPS` (role 3), out of the platform part,
exactly like 2. Same cap, same notice, same `maxCutBps` argument. See 8.5 for why the launch value is 0.

## 8. Signed buys: gasless purchase (`contracts/seal/src/AccessOrders.sol`)

### 8.1 Why not MPP or x402
**Checked on 2026-12-12 against `https://mpp.dev/llms-full.txt`** (fetched whole, 1.55 MB, and read at the sections below; this
was done in the review-fix round, not in the first draft, which had taken the claims from the brief). The owner's condition was to
adopt MPP only if it really fits. It does not, for three reasons, each from a page of that file:
1. **Subscriptions are seller-server state, with Tempo access keys.** Guide "Bill on a schedule with subscriptions", section
   Overview: "The seller's server stores the subscription after the first payment succeeds"; the production checklist says "Store
   subscription records in a durable atomic store"; "Revoke the access key": "Revoking the access key doesn't cancel the
   seller-side subscription record". Page "The subscription intent for recurring payments": "A `subscriptionId` alone doesn't grant
   access" and reuse "is application-defined". Page "Tempo subscriptions" (method list): "subscriptions backed by scoped access keys".
   So the truth about "who is paid up" is a database of the seller, not a contract anyone can read and call.
2. **The EVM method is one-shot.** Page "EVM payment method for stablecoin charges": it "enables MPP payments using EIP-3009 token
   authorizations. It supports the charge intent for one-time stablecoin payments". Section Charge: "The client signs an EIP-3009
   authorization". No subscription or session intent is listed for EVM. (The Solana page says the spec defines a subscription intent
   but "this page doesn't provide a runnable SDK implementation".)
3. **Our contract is the source of truth** for renewals (allowance, 30-day periods, anyone may renew, no grace), so a method that
   keeps the state elsewhere would give two answers to "is this person paid up".
x402 was **not read** in this round beyond what that file says about it (its comparison page says "exact" maps onto MPP's charge); the
no-fit conclusion for x402 rests on the same EIP-3009 one-shot reading.
**What would make MPP fit:** an EVM `subscription` method (or a custom payment method, page "Custom payment methods") whose credential
is an order like ours and whose renewals pull from an on-chain allowance that a contract enforces, with the contract, not the seller
server, holding the period. The page "Payment methods" (status table) lists Tempo as the only method with a runnable `subscription` (Solana: "specification only"), and EVM with "Charge" only. That is also the one
idea we keep: a signed payment authorisation that any facilitator may submit.

### 8.2 The typed order (EIP-712)
Domain: name `"Creaton Orders"`, version `"1"`, `chainId`, `verifyingContract` = the `AccessOrders` address (OZ `EIP712`, which
rebuilds the separator if the chain id changes). `AccessOrders.sales` and `AccessOrders.token` are immutable constructor arguments (section 2, Deployment) and `AccessSales.orders` is
immutable, so a signature is bound to exactly one pair. Type string (11 fields, readable names because wallets show them):

```
Order(address buyer,uint8 kind,bytes32 plan,uint32 number,uint8 scope,uint8 months,address to,uint256 maxPrice,uint16 maxCutBps,uint256 nonce,uint64 deadline)
```

| Field | Meaning and strict rule (`BadOrder` otherwise) |
|---|---|
| `buyer` | The payer and signer, **never zero**. Dollars come from here, never from the relayer |
| `kind` | 1 item (`number`, `to`), 2 pass (`scope`, `to`), 3 subscribe (`to == buyer`), 4 gift months (`months` 1 to 12, `to`); anything else is `BadOrder` |
| `plan`, `number`, `scope` (0 to 2), `months` | As in `buyItem`, `buyPass`, `giftMonths`; every field a kind does not use must be zero |
| `to` | The recipient. Signed, so a relayer cannot redirect it. **Never zero** for kinds 1, 2 and 4 (for kind 3 it equals `buyer`, so it is non-zero too) |
| `maxPrice`, `maxCutBps` | The buyer's two ceilings, enforced by the same `_checkCeilings` (for a gift, `maxPrice` is per month) |
| `nonce` | Unordered, Permit2 style: word `nonce >> 8`, bit `nonce & 255` |
| `deadline` | `now <= deadline <= now + 1 day` (`Expired`, `DeadlineTooFar`); **`now` is `block.timestamp`, the sequencer's clock**, which ROBINHOOD-CHAIN.md 3 says can differ from real time (up to 24 hours back, 1 hour ahead): the app builds the deadline from the chain's time, never the device clock (11) |

```solidity
struct Permit { uint256 value; uint256 deadline; bytes signature; }   // empty signature = no permit
function fill(Order calldata o, bytes calldata signature, Permit calldata p) external;   // ANY relayer
function invalidateNonces(uint256 word, uint256 mask) external;                           // the buyer's own cancel
function hashOrder(Order calldata o) external view returns (bytes32);  function nonceWord(address buyer, uint256 word) external view returns (uint256);
event OrderFilled(address indexed buyer, address indexed relayer, uint256 nonce, bytes32 indexed plan, uint8 kind);
event NoncesInvalidated(address indexed buyer, uint256 word, uint256 mask);
error Expired(); error DeadlineTooFar(); error NonceUsed(); error BadSignature(); error BadOrder();
```

### 8.3 `fill`, in this order
1. Deadline checks; kind and field rules (including `buyer != 0` and `to != 0`, so nothing relies on how a library treats address zero). 2. Nonce unused (`NonceUsed`). 3. `SignatureChecker.isValidSignatureNow(buyer, digest,
signature)`: an EOA by `ecrecover` (low s only) or a smart wallet by **ERC-1271** (`BadSignature`). 4. Mark the nonce used.
5. **Permit, best effort and raise-only:** the permit is attempted only if `p.signature` is not empty **and `p.deadline <= o.deadline`
and `p.value > token.allowance(buyer, sales)`**; otherwise it is skipped silently (never a revert: the buy's own allowance check then
decides, with the readable `AllowanceTooLow` when it is short). When attempted, `try` the token's `permit(buyer, sales, p.value, p.deadline, sig)`: a
65-byte signature uses the standard (v, r, s) form, any other length the bytes form USDG also offers (ROBINHOOD-CHAIN.md 5; the
selector of the bytes form is **assumed from the README, check it with an `eth_call` first**). A revert or no such function is
caught and ignored. 6. `sales.buyFor(buyer, msg.sender, purchase)`. 7. Emit. The whole call is atomic: a refused buy
(`AlreadyOwned`, `PriceAboveMax`, `Paused`, no allowance) reverts and **the nonce is not consumed**.

**Permit is not a griefing vector, and it can only raise.** EIP-2612 *sets* the allowance to `value`; it does not add. The allowance to
`AccessSales` is shared by every plan the buyer subscribes to, so a permit that lowered it would starve other renewals. Hence the
raise-only rule: **the app signs `value = currentAllowance + amountNeeded`** (item or pass: `maxPrice`; gift: `maxPrice * months`; subscribe:
`maxPrice * 12`, the first month and a year of renewals), never a bare price, and `fill` applies a permit only above the allowance read at
fill time. A permit made for a cancelled order, or any stale lower one a relayer attaches, is skipped; one that is applied raises the
allowance to a value the buyer signed and that expires no later than the order. Someone who copies the permit from the mempool and spends it
first makes ours revert, but the allowance it set is exactly what ours would have set, so ours is skipped (allowance now equals
`value`, not above it) and the buy goes ahead. An order with no permit and an existing allowance works. A bad or missing permit with no
allowance ends in the readable `AllowanceTooLow` from `AccessSales`, not a silent success. The permit's `spender` is `AccessSales` (not
`AccessOrders`), so the same allowance serves later renewals (3.6). **`invalidateNonces` cancels the order, not the permit** (the token's
permit nonce is its own): a buyer who wants to cancel without ETH keeps the deadline short (the app uses 30 minutes); any newer permit
from the buyer, even with value 0 (8.7), uses up the token nonce and kills every older unused permit. The dollar of the test network (`PlayDollar`) has no permit, so
gasless buys there need an approval first; `contracts/pot` is frozen this wave.

### 8.4 What a relayer can and cannot do
Can: choose whether and when to submit before the deadline, attach or drop the permit (it can only raise the allowance, up to a value
the buyer signed that has not expired), batch many orders in many transactions, and earn `relayBps` if the owner ever sets it.
**Cannot:** change the buyer, recipient, kind, plan, number, scope, months or either ceiling (all signed); make the buyer pay above
`maxPrice` or cut above `maxCutBps`; spend a nonce twice; use an order on another chain or another contract; use a permit for anything
but this spender; **lower the buyer's allowance**; move any dollar the buyer did not authorise. Cost to a relayer: gas on a
failed submit, so relayers simulate with `eth_call` first. A buyer without ETH cannot cancel a signed order, so deadlines are short
(the app uses 30 minutes, the contract caps at one day); a buyer who has ETH calls `invalidateNonces` (orders only, see 8.3). A smart-wallet buyer's own
ERC-1271 code runs inside `fill`; it can only waste the relayer's gas. Undeployed smart wallets (ERC-6492) are not supported.

### 8.5 Do relayed buys pay the operator part?
**Decision: no, `relayBps` is 0 at launch.** The part is a parameter (7, with the same cap, notice and `maxCutBps` argument), so turning
it on later is a 14-day owner change and never a redeploy. Reasons: it is a new fee line the owner has not agreed to; it can only
come from the platform's own 5%, so it never costs a creator or buyer, and the owner can later see real gas cost on Robinhood Chain
(not measured here); Creaton's own relayer pays gas as a cost of acquiring buyers at launch. The one risk of turning it on is a buyer who relays their
own order to get a rebate from the platform: harmless, by the same argument as an operator renewing its own subscription.

### 8.6 Order vectors (shared fixture with TypeScript)
Domain name `Creaton Orders`, version `1`, chain 4663, verifying `0x1000000000000000000000000000000000000001`; buyer
`0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` (the first anvil key `0xac09...ff80`); plan `0xaa` x 32; gift recipient
`0x00000000000000000000000000000000000b0b01`. Hand-checked with `cast keccak`, `cast abi-encode` and `cast wallet sign --no-hash`
for vector 1; the other three by the same script. Order type hash `0x17e164e8...dfa8fe4`, domain type hash `0x8b73c3c6...b39400f`,
domain separator `0x2d442aeba4a4627f96ae98f509ed3fb1476eea3fb914f56cd4da5705a490543c`, EIP-2612 type hash `0x6e71edae...6126c9`.

| # | Order (kind, number, scope, months, to, maxPrice, maxCutBps, nonce, deadline) | Digest |
|---|---|---|
| 1 | item, 7, 0, 0, buyer, 4,000,000, 500, 1, 1,800,000,000 | `0xf2b141c60a85aace621e61038003a7cb5bf52cd2a684342a561285135ae50071` |
| 2 | pass, 0, 1, 0, B0B, 20,000,000, 500, 258 (word 1, bit 2), 1,800,000,000 | `0xc26f629fe4dbce43fd19e4d5dc25838ecbe789f64b616f9d702a347811c7ee9a` |
| 3 | subscribe, 0, 0, 0, buyer, 8,000,000, 500, 2, 1,800,003,600 | `0x78102f58fd3055414247519fb6498cee3eec50256912a361aae7c188f0e41069` |
| 4 | gift, 0, 0, 6, B0B, 8,000,000, 500, 3, 1,800,000,000 | `0x89aed845fbf2b9ec35ea319382702502e4b808cc670c439d8855fb168b39e186` |

Signatures (r, s, v; v 27 or 28), struct hash of vector 1 `0xe9df0d89...db9cd24`:

```
1 0x7be6c3c94da05b5aa46191c0e4982f44d536cb473b5877463e538b30dcdd3084180bb464b753aad2ac85f6a8779ff8579d8abd06975a23c88090f60c9aedc3941b
2 0x256224007675b5d3ce0731d935b8e4b9b00f87447cff686000a177f3aa569277249eb2a36d97d73fabfca9599210cc0f19f1b73b2b7dc5696e1ea93006e22d011c
3 0xd9559f6652d4cc15ba01ae2573377ba0d2e6556fa33a31354b7d824207dc4a300da2c04c8b0e5357bd18213dcbd22e43efe9bc16efdf2a318f0d52ade8b590a11b
4 0x990ccc8d2101b85cf9980dff053a67dbb56ec54f1be2402132376c641620bada6c45565c4309ff66833ffaab8ae0d33fa81866338fbe261079fc572fb4d909221c
```

Solidity (`hashOrder` with a contract deployed at that address via `vm.etch`, `vm.chainId(4663)`) and `access-orders.ts` must both
reproduce every digest, and the signatures must recover to the buyer. **Clock:** forge starts at timestamp 1 and the vector deadlines
(1,800,000,000 and 1,800,003,600) are in the future (15 January 2027), so every test that fills a vector first calls
`vm.warp(1_799_999_000)`, which puts both deadlines inside `now <= deadline <= now + 1 day`; without it `fill` answers
`DeadlineTooFar` before any signature is read.

### 8.7 Stopping renewals without ETH
A relayed subscribe leaves `renewing = true` and a permit of up to a year of pulls. D2 gives the buyer the right to stop, and a buyer who holds only
the dollar cannot pay for `cancel`. **The route (decision 15):** the app signs an EIP-2612 permit for spender `AccessSales` with
`value = 0` and a 30-minute deadline (chain time); anyone, Creaton's relayer or a stranger, submits it straight to the token (permissionless).
The allowance becomes 0, so every later `renew` returns `RENEW_ALLOWANCE_TOO_LOW` (9) or reverts `AllowanceTooLow`, nothing is pulled, and
access runs to `paidUntil` (D2). It also kills any older unused permit (token nonce). Honest limits, which the copy must say in plain words
("stops every renewal from this wallet; you keep access to the end of what you paid"): (a) it is wallet-wide, because the allowance is
shared, and the app can follow it with a fresh permit sized for the subscriptions the buyer wants to keep, but a single plan cannot be
stopped on its own without ETH (order kind 5 is the later answer, 12); (b) the on-chain subscription still reads `renewing`, so the app
shows "renewals off (no allowance)"; (c) it needs some relayer willing to submit, and with none the buyer needs ETH; (d) whether USDG
accepts a zero-value `permit` is **not verified**: check with an `eth_call` first (12).

## 9. Guard tests (each one broken once on the named line, seen red, restored)

Rules for all of them (foundry.toml: `isolate = false`, a whole test is one transaction): use `vm.expectRevert(Selector)`, never bare;
a row that names no production line that can be broken is marked **documentation test, not a guard** and is not counted;
assert the **state after** (subs, owed, pools, earned, balances, nonces) so a revert for the wrong reason cannot pass; run every
break in the default mode and the guard tests that read state once more with `--isolate`. Gas pins skip under `--isolate` (shown as
skipped). The report says, per row, which line was broken and which test went red. Nothing here has been run.

| Guard | Production line it protects | Test (the break) |
|---|---|---|
| Carve cap at propose, both fields | `_checkCarve`: `renewBps/relayBps <= platformBps` | `proposeCarve(501,0)` reverts `BadSplit` (drop the check) |
| Carve cap re-checked at apply | `applyCarve` calling `_checkCarve` | propose carve 300, split platform to 200, apply: `BadSplit` (drop the re-check) |
| Both apply orders caught | `applyCarve` and `applySplit` re-checks | carve in force 100, platform 500; propose carve 300 and split platform 200 (both pass at propose); apply carve then split: `BadSplit` at the split; reverse order: `BadSplit` at the carve; the state after each failure is the state before it (drop the re-check in `applySplit`, then drop it in `applyCarve`: each order goes red) |
| The part is clamped | `part = min(op, platformFull)` in `_accrue` | force `renewBps > platformBps` with `vm.store` on the `_carve` slot (the slot number comes from `forge inspect AccessSales storageLayout`, pinned as a constant next to an assertion that `carveOf()` reads back the written value, so a layout move fails loudly): a renewal still succeeds, the operator gets `platformFull`, the platform part is 0, the parts add up to the price (remove the `min`: panic 0x11, red) |
| Platform cannot undercut the carve | `_checkSplit` new `platformBps >= carve` in propose and apply | `proposeSplit(platform 100)` with carve 200 reverts (drop it) |
| 14-day notice, owner only, newer replaces | `proposeCarve/applyCarve` due check, `_requireOwner` | `NotYet` at due - 1, ok at due; `NotOwner` (drop each) |
| Total cut and signed ceilings unchanged | `_checkCeilings` reads only the three old parts | `maxCutBps` 500 still buys, subscribes and renews with carve 200 (add carve to the sum) |
| Creator side never depends on the operator | `_accrue` takes the carve only from `platformFull` | fuzz: creator equal with and without an earner; the five parts sum to the price; `op <= platformFull`; vectors of 2 (put dust into `op`) |
| Operator pointer rules | `_checkOperators`: zero or code, not `this`, not `quote`; notice; owner | EOA, self, dollar revert `BadAddress`; `NotYet`; `NotOwner` (drop each) |
| The set can never block a renewal | assembly `staticcall` with `SET_GAS` and a 32-byte answer | mocks: reverts, burns all gas, EOA, no code, 1-byte answer, 64-byte answer, dirty top bits on `pick`, **`isOperator` answering 2, and answering 1 with 33 and 64 bytes**, 1 MB return, non-member answer: `renew` and `renewMany` succeed, part to platform, and **the slot is open** (a failing `pick` never gives `SlotReserved`); measured gas stays under a bound (replace with a high-level `try`: the no-code and short-answer cases revert; accept any non-zero word as true: the answer-2 mock earns, red) |
| The slot is reserved for its assignee | `_renewOne` decision row 4 (refusal 11) | set with 4 operators, `renewBps` 200, `pick` answers A: B and a stranger N renewing in the slot through `renew` get `SlotReserved` and through `renewMany` get code 11; **storage identical before and after** (subs, `renewals`, owed, pools, earned, balances); `renewals` unchanged and the next assignment unchanged after the refusals; S renews in the slot and earns 0; A renews and earns role 1; `renewable` with `from` = B or N answers 11, with `from` = A or S answers 0. A failing `pick` (mock reverts, burns gas, empty list) and `renewBps == 0` and no set each leave N free to renew (break: delete the refusal, N renews in the slot, red; second break: refuse S too, the S case goes red) |
| Slot edges to the second | `inSlot` comparison | the table in 4 at +-1 s for A, B, N, S (`<` to `<=`) |
| Only the assigned operator earns in the slot | row 2 `pick == msg.sender` | A earns and B and N are refused (11); S gets 0 and the part is in the platform pool (pay the caller in the slot) |
| Takeover pays operators only | row 6 `isOperator` | N gets 0 after the slot; removed operator gets 0 but keeps old earnings (skip the check) |
| Non-operators never earn | `earner = 0` default | subscriber, creator, keeper renew (in takeover): platform pool has the full part (always pay `msg.sender`) |
| Exact rotation, no grinding | seed uses `renewals`, not time | vectors of 4: n = 3 cycles; renewing at three different late seconds leaves the next assignment equal; two subscribers differ (seed from `paidUntil`) |
| Counter moves only on `renew` | `renewals` increments in `_renewOne` only | subscribe, gift, resume, cancel leave it; a failed or refused (codes 10 and 11) renewal leaves it (increment in `_extend`) |
| Off means off | row 1 | no set, or carve 0: every number equals today's, the slot is open, differential against the old expectations |
| Nobody renews: nothing accrues in advance | only a successful renew accrues an operator part (`earner` is non-zero nowhere else) | subscribe, buy, pass, gift and a full lapse (warp past the late window) with 4 operators: every `earnedOf` is 0, `claimEarned` gives `NothingToClaim`, each sale's platform pool is the full `platformBps` part (break: make `subscribe` accrue the operator part to `pick(seed)`; red). Complements "non-operators never earn", which covers a renew by the wrong caller |
| `operatorFor` equals who earns | `_assigned` shared by view and `renew` | 50 subscribers, 4 operators, the view predicts the earner every time; **after `slotEndsAt` it returns `(0, slotEndsAt)`** (break: return the assigned operator after the slot); an `applyCarve` between the view and `renew` makes `renew` use the new `renewBps`; TS mirror agrees (compute the view from another seed) |
| Set change inside a slot | `OperatorSet.apply` plus the shared `pick` call | documentation test, not a guard: owner applies an add during the slot, the assignment changes, the old assignee is refused, the new one earns, takeover opens on time (no production line decides this beyond rows already guarded) |
| Pause across a slot does not move the slot | `inSlot` uses `paidUntil` and `now` only | pause from `P - 3d + 1h` to `P - 2d + 1h`: at unpause + 1 s takeover rules apply, so B earns role 2 and N renews earning 0 (break: add `unpausedAt + OPERATOR_SLOT` to the slot end; B is refused, red) |
| Batch codes and clean refusals | every refusal before any write; `trySafeTransferFrom` | mixed batch (ok, early, late, not renewing, price above max, low balance, low allowance, **reserved slot (11)**, blocked address that reverts, blocked address that returns false): exact codes; failing items change nothing; duplicate gives `TOO_EARLY`; 51 items `TooManyItems`; paused reverts `Paused` before the size check; empty gives empty; `isOperator` is asked at most once per batch and not at all when every item is refused earlier (use `_pull` in the loop) |
| Each code has its own error | `_refuseRenew` branches | table-driven: one single `renew` per code 1 to 11 reverts with the error of that code and changes nothing; in particular **a subscriber the token refuses reverts `TransferFailed`** (break: delete the `RENEW_TRANSFER_FAILED` branch; it falls to the last branch and the test goes red, because the table expects `TransferFailed`). The final `assert(false)` is unreachable and not tested |
| Token faults still revert all | exact-amount check | fee-on-transfer token: `TokenMisbehaved`, nothing moved |
| `renew` equals a batch of one | shared `_renewOne` | twin worlds, same events and storage; a re-entering token is stopped by `lock` |
| Token outage and recovery | `pause`/`unpause` reopening the late window; code 10 | mock token that reverts every transfer (an outage) from `P - 1 day` to `P + 8 days`: `renew` returns `TransferFailed` and `renewMany` returns code 10 for those items with every storage value and `renewals` unchanged; at `P + 8 days` the window is closed (`TooLate`); the token recovers; the owner calls `pause()` then `unpause()`; `renew` now works inside 7 days of `unpausedAt` and restarts the period from that day (break: ignore `unpausedAt` in the late edge; red). Documentation of the runbook in 12 |
| `claimEarned` | zero first, `_send` | pays exact, pays `who` not the caller, second call `NothingToClaim`, works paused, a blocked recipient blocks only itself, re-entry fails (pay before zeroing) |
| Balance covers everything | accounting in `_accrue` | the existing invariant (`balance >= Σ owed + pools`, `AccessSalesMoney.t.sol`) gets operator actions and `Σ earned`: `balance >= Σ owed + pools + Σ earned`, plus an equality `balance == Σ ...` since the handler never sends dollars to the contract (break: do not subtract the part from the platform part, so the sum exceeds the balance, red; the opposite error, subtracting twice, only the equality catches) |
| ABI guard | the list in `AccessSalesPass.t.sol` | new state-changing names `renewMany`, `claimEarned`, `proposeCarve`, `applyCarve`, `proposeOperators`, `applyOperators`, `buyFor` added on purpose; none contains a banned word |
| `buyFor` only from `orders` | `msg.sender == orders` | anyone else: `NotOrders`; with it removed a stranger could pull any allowance (drop the check) |
| Set contract | `queue`, `apply`, caps | 14 days minus 1 s fails (`NotYet`), 14 days works, **only the owner applies: a stranger gets `OwnableUnauthorizedAccount` even when due (drop `onlyOwner` from `apply`)**, only owner queues or cancels, 33rd reverts `TooMany`, duplicates, middle removal keeps `pick` and `isOperator` consistent, empty `pick` is zero |
| `AccessOrders` is created and wired | `AccessSales` constructor body | `orders().code.length > 0`, `sales() == address(sales)`, `token() == quote()`; the deploy script writes `orders` (break: pass `address(0)` as the sales argument; red) |
| Size and initcode | named limits (section 1) | runtime test and `test_creationCodeStaysUnderTheInitcodeLimit` (break: add a 20 KB unused constant to `AccessOrders`; the initcode test goes red) |
| Digest equals the vectors | type string, field order, domain name and version | the four digests and signatures (after `vm.warp(1_799_999_000)`); the per-field tamper table below (break: leave `to` out of the struct hash; swap two fields in the type string; change the version to "2"; each goes red) |
| Deadline and nonce | `fill` steps 1 and 2 | `Expired` at deadline + 1, ok at deadline; `DeadlineTooFar` at now + 1 day + 1; replay `NonceUsed`; word and bit; `invalidateNonces` cancels; a failed buy does not consume the nonce |
| Chain and contract binding | OZ `EIP712` (a library we do not edit) | documentation test, not a guard: `vm.chainId` change or a second `AccessOrders` at another address gives `BadSignature`. The only line of ours is the domain name and version, covered by the vectors row |
| Smart wallets | `isValidSignatureNow` | a 1271 mock wallet fills; wrong magic value `BadSignature`; code that burns gas hurts only the caller |
| Permit paths | step 5 | permit with zero allowance fills; copied permit (spent first) fills; garbage permit with allowance fills; garbage with none `AllowanceTooLow`; token without `permit`; bytes form |
| A permit only raises | step 5 `p.value > allowance` | allowance 500 and a permit of value 4: skipped, allowance still 500 and the buy fills; a stale lower permit (made for another, cancelled order) attached by a relayer is skipped; a larger permit is applied; after a gasless buy on plan X the renewal of the subscription to plan Y still works (allowance covered both); `invalidateNonces` leaves the permit signature usable at the token (documentation test, not a guard) (break: apply every permit; the 500 test and the plan Y test go red) |
| A permit expires with its order | step 5 `p.deadline <= o.deadline` | a permit whose deadline is later than the order's is skipped, and with no allowance the fill ends in `AllowanceTooLow`; an equal deadline is applied; a permit past its own deadline is swallowed by the `try` (break: drop the comparison; the first case fills, red) |
| Zero or invalid parties | step 1 `buyer != 0`, `to != 0` | buyer 0 with an empty signature and with a garbage one reverts `BadOrder`; `to == 0` on kinds 1, 2 and 4 reverts `BadOrder`; assert the selector, and the nonce stays free (break: drop the buyer check; the revert becomes `BadSignature` and the selector assertion goes red; keep also a mock check that `SignatureChecker` rejects signer 0, documentation test) |
| A relayed subscriber stops without ETH | the allowance check in `_renewState`; the token's `permit` | buyer has 0 ETH (asserted) and never sends a transaction: it signs a zero-value permit (the mock dollar has both permit forms), a relayer submits it to the token, then `renew` returns `RENEW_ALLOWANCE_TOO_LOW`, nothing is pulled, `hasAccess` holds until `paidUntil` and `renewMany` shows code 9 (break: skip the allowance check in `_renewState`; the result becomes code 10, red) |
| Relayer powers | steps 1 to 6 | recipient, kind and price are what was signed; price above `maxPrice` gives `PriceAboveMax`; `ItemBought.payer` is the buyer and the relayer's balance is unchanged |
| Relay carve | row of 7 | default 0 earns 0; `relayBps` 100: relayer earns `floor(price*100/10000)` as role 3, creator unchanged, platform reduced |
| Subscribe by order | kind 3 | `to != buyer` is `BadOrder`; the buyer is subscribed with the order's `maxPrice`; the permit's allowance pays the next renewal; paused fill reverts and the nonce stays free |

**Per-field tamper table for "Digest equals the vectors".** Each row takes the signed order and signature of the named vector, changes
**one** field to the value shown, calls `fill` with the original signature, and expects exactly the shown selector (`vm.expectRevert(selector)`); afterwards
the nonce bit is still free (`nonceWord`), no purchase happened and balances are unchanged. `fill` checks deadlines, then kind and field
rules, then the nonce, then the signature (8.3), so a value that breaks a rule gives `BadOrder`/`Expired`/`DeadlineTooFar`, never `BadSignature`.

| Field | Vector | Tampered to | Expected |
|---|---|---|---|
| `buyer` | 1 | `0x...beef` (non-zero) | `BadSignature` |
| `buyer` | 1 | `address(0)` | `BadOrder` |
| `kind` | 1 | 2 (pass; `number` 7 is now an unused field) | `BadOrder` |
| `kind` | 1 | 3 (subscribe; `number` 7 unused) | `BadOrder` |
| `kind` | 1 | 0 and 5 | `BadOrder` |
| `plan` | 1 | another bytes32 | `BadSignature` |
| `number` | 1 | 8 (kind 1 uses it) | `BadSignature` |
| `number` | 2 | 1 (kind 2 requires 0) | `BadOrder` |
| `scope` | 2 | 2 (kind 2 uses it) | `BadSignature` |
| `scope` | 2 | 3 (out of range) | `BadOrder` |
| `scope` | 1 | 1 (kind 1 requires 0) | `BadOrder` |
| `months` | 4 | 7 (kind 4 uses it, 1 to 12) | `BadSignature` |
| `months` | 4 | 0 and 13 | `BadOrder` |
| `months` | 1 | 1 (kind 1 requires 0) | `BadOrder` |
| `to` | 1 | `B0B` (kind 1 uses it) | `BadSignature` |
| `to` | 2 | `address(0)` | `BadOrder` |
| `to` | 3 | `B0B` (kind 3 requires `to == buyer`) | `BadOrder` |
| `maxPrice` | 1 | 4,000,001 | `BadSignature` |
| `maxCutBps` | 1 | 501 | `BadSignature` |
| `nonce` | 1 | 2 (unused) | `BadSignature` |
| `deadline` | 1 | 1,800,000,001 (inside the allowed range after the warp) | `BadSignature` |
| `deadline` | 1 | `now - 1` | `Expired` |
| `deadline` | 1 | `now + 1 day + 1` | `DeadlineTooFar` |

New mocks (test dir only): a permit-capable dollar with both permit forms, an ERC-1271 wallet, a configurable hostile set (every answer shape in the "set can never block" row), a token that can be switched into an outage, a 2:1 weighted set (proves the seam: unchanged `AccessSales`, `pick` by weight).

## 10. Gas pins (written down on purpose; numbers are estimates until measured)

`AccessSalesGas.t.sol` keeps its method (one cold call as the first action). New rows, with the reason each time: `renew` with
no set (existing 62,355: expect +2 to 4k for the set and carve reads; update the pin and 3.12 with that reason); `renew` as
the assigned operator, first ever earn (about +35k: `pick` call, new `_earned` slot, event); a later earn (about +15k); `renew`
in takeover by an operator and by a non-operator (about +9k and +7k); `renewMany` of 1 and of 10 (one of them with a reserved item); the `pick` call that refuses a renew in the slot costs gas but writes nothing, so it has no state-change pin; `claimEarned`; `proposeCarve`
first and replacing, `applyCarve`; `proposeOperators`, `applyOperators`; `buyFor` for each kind; the four old buys (expect 0 to
+300 for the wrapper); the deploy pin (now includes creating `AccessOrders`; the reason is written in the test). New file `AccessOrdersGas.t.sol` with the same
`_pin`: `fill` for each kind without permit, with permit applied, with permit skipped (the extra `allowance` read), with a 1271 wallet; `invalidateNonces`; `OperatorSet.queue`, `apply` (first
and 32nd), `pick` and `isOperator` (the 100,000 cap needs a margin test at 32 members). `test_everyFunctionThatChangesStateHasAPin`
fails until all are pinned.

## 11. TypeScript mirror (new files only, `packages/creaton-core`)

| File | Content |
|---|---|
| `src/storage/access-operators.ts` | constants; `renewalPartition(price, split, renewBps, earned)`; `assignmentSeed(plan, subscriber, renewals)` (via `launchpad/evmAbi.ts` `encodeParameters`, `keccak256Hex`); `pickIndex(seed, n)`; `renewalWindow(paidUntil, unpausedAt)` giving `opensAt`, `takeoverAt`, `closesAt`; `renewalRole(...)` returning the role 0 to 2 or `refused` (code 11); `operatorFor` mirror (zero after `slotEndsAt`) |
| `src/storage/access-orders.ts` | `ORDER_TYPE`, domain, `orderTypedData` for `eth_signTypedData_v4`, `orderDigest`, `permitTypedData`, `permitValue(currentAllowance, amountNeeded)` (current plus needed, in bigint, capped at 2^256 - 1; never a bare price), `stopRenewalsPermitTypedData` (value 0, 8.7), `nonceWordAndBit`, `buildOrder` |
| (`buildOrder`, deadline) | It takes **`chainNow`**, the `timestamp` of the latest block the caller read with `eth_getBlockByNumber('latest')`, and signs `chainNow + ttl` (`ttl` 1,800 s by default). It **never reads `Date.now()`**, and refuses a deadline over `chainNow + 86,400` and every field-rule violation (`BadOrder`, `buyer`/`to` zero) before the wallet prompt. The block read itself is the wallet layer's (wave 3b); a test injects a `chainNow` a day ahead of and a day behind the stubbed device clock and expects `chainNow + 1,800` both times (break: use `Date.now()`; red) |
| `src/storage/access-orders-copy.ts` | plain-words error sentences for the new errors, including `SlotReserved` and `TransferFailed` (no revert names in main copy) and the "stop all renewals from this wallet" sentence of 8.7; `access-copy.ts` is not touched |
| `test-fixtures/access-operators.json`, `access-orders.json` | the tables in 2, 4 and 8.6; read by Solidity tests too (add the folder reads as `access-split.json` does) |
| `*.test.mjs` for each | `node --test`, plus the generated ABIs |
| `src/storage/access-sales-abi.generated.ts` (regenerated), `operator-set-abi.generated.ts`, `access-orders-abi.generated.ts` (new) | add the two targets to `scripts/seal-app-abi.mjs` and their `-abi.test.mjs`; `access-read.ts` and `access-split.ts` stay as they are (no export line is needed: package exports are `./*`) |

## 12. Launch limits, and not in this wave

**Launch limits (what the contract cannot fix).** Real-money launch stays gated by ACCESS-AND-PAYMENTS.md O12 (counsel, review and
audit before a real stablecoin and chain); nothing here changes that. Paxos can pause all USDG transfers and approvals and freeze or
wipe one address (ROBINHOOD-CHAIN.md 5, 6), and the chain operator may block addresses (8): (a) if the `AccessSales` address itself is
frozen, every owed, pool and earned balance is stranded and **no rescue path exists in the contract**; the exposure is what is
unclaimed, so keepers claim and sweep often and the owner keeps pools small; (b) "no recipient can block a sale" covers sinks and
payees, not the token's own admin; (c) if USDG is paused for more than the 7-day late window, subscribers with funds and allowance
would lose access through no fault. **Runbook for a long USDG pause:** after the token works again, the owner calls `pause()` then
`unpause()`; `unpausedAt` is set and every missed renewal window reopens for 7 days (tested in 9, "Token outage and recovery"); items
the token still refuses return code 10 in `renewMany` and change nothing. **Tested with a mock token only, not with the real USDG**;
it needs the owner key to be available and the token to work first. (The chain document, ROBINHOOD-CHAIN.md 8 and 10 item 4, says the
same.)

**Not in this wave.**

Token emission, staking and slashing (seams: the `Earned` role 1 and 2 events, `isOperator` returning false as "jailed", a
swappable `operators` pointer; any later per-renewal reward must redo the no-profit argument in 4); order kind 5 (a gasless
per-plan cancel; a new order kind is a contract change, measure bytes first); an ordered takeover (13, question 2); changes to
`scripts/access-keeper*.mjs` (wave 3b makes it operator-aware: `renewMany`, `claimEarned`, the fallback at `paidUntil - 1 day`); the key
server's confirmation mode (from the Arbitrum audit); per-plan operators, reputation, payout redirection, a minimum claim, batched
`fill` (a forwarder would become the relayer), ERC-6492 wallets, Permit2 and EIP-3009 routes (USDG supports 3009; useful later for
one-time buys with no allowance), `contracts/pot`, `PlanAccess.sol` and the old keeper.

**Doc changes.** Now: this file and one pointer line in ACCESS-AND-PAYMENTS.md. After the build (lead): 3.3 (renewal row: platform 3,
operators 2), 3.6 (renew and operators), 3.9 (`claimEarned`), 3.11, 3.12 (pins), 5 (name the two kinds of operator), 8.1 (new
decisions: relay fee at 0, the owner-curated set, Robinhood-only size if lever 4 is used), the ABI test lists and ROBINHOOD-CHAIN.md 5
(the signed buy is now designed here).

**What the report must say was not tried:** no real chain, no real wallet (field display of the typed order in a real wallet),
no outside audit, the USDG bytes-form permit selector and a zero-value USDG `permit`, **no freeze or pause behaviour of the real USDG**,
the 96 KB runtime and 192 KB initcode limits on a real deploy (or `eth_estimateGas` on the chain), Nitro sequencer ordering under
load, the chain-time skew against a real clock, and every gas and size number above (all estimates until measured).

## 13. Questions for the owner (ask before wave 3b adapts the keeper)

Each has a build default, so the build is not blocked; the answer only decides whether wave 3b builds against the right set.

1. **Is a renewal operator the same thing as the future key-server and storage operators?** The owner's words ("operators ... receive
   fees too") and ACCESS-AND-PAYMENTS.md 3.3 and O8 (key keepers 2, storage keepers 3) could mean one network of operators that does
   everything, or a separate list for pulling renewals. **Build default and recommendation: a separate, owner-curated list now**
   (what this spec builds); the later key and storage networks can become the pullers by the owner proposing a weighted set through
   `proposeOperators` (the seam exists, 14 days notice, `AccessSales` unchanged). If the answer is "one network", nothing here is
   wasted, but wave 3b's keeper must read its list from that network instead of `OperatorSet`.
2. **Should the takeover be an ordered queue?** Today after the 24-hour slot the right is first come first served (4, known
   unfairness). The cheap fix: the operator at `pick(seed + 1)` has `[P - 2d, P - 1d)`, then anyone in the list; one more set call, about
   300 bytes, new rows and tests. **Default: not built**; the keeper report shows earnings per operator so the skew is visible.
3. **Zero-ETH stop is wallet-wide** (8.7). Default: accept it and say so in the copy; a per-plan gasless cancel is order kind 5 later.

## 14. What changed after review (one line each; the decisions are in the sections above)

Slot made hard (0 row 4, 4, 9). Permit raise-only and bound to the order deadline (8.3, 8.4). Zero-value permit as the zero-ETH stop
(8.7). Constructor wiring and no-callback rule (2). Initcode budget and named test (1). Per-field tamper table and the vector warp (8.6, 9).
Every unfalsifiable row given a break or marked documentation (9). Set `apply` owner-only (3, decision 16). `buyer` and `to` never zero
(8.2). Code 10 branch, code 11, `_refuseRenew` fallthrough, old-caller wording (0, 5, 6). Accrual clamp and the two-order sequence test (2, 9).
`operatorFor` after the slot, `isOperator` answer shapes, `renewBps` at renew time, `renewMany` check order (5, 9). Launch limits and the
USDG outage runbook (12, 9). Chain clock for deadlines (8.2, 11). Operator meaning and takeover fairness as owner questions (13).


## 15. Built, B1 operator set and round-robin renewals

Built in `contracts/seal` (not committed; the lead commits). 490 tests pass in the whole seal suite (403 before; `forge fmt` clean; also
run once with `--isolate` for the operator suites).

**What exists.** `src/IOperatorSet.sol` (`isOperator`, `pick`), `src/OperatorSet.sol` (owner-managed list, 32 seats, 14 days notice per
change), and in `AccessSales.sol`: the `Carve` (`renewBps`, `relayBps`, 14 days notice, owner only, both at most `platformBps`, checked in
propose, apply and every `proposeSplit`/`applySplit`), the `operators` pointer with its own proposal and apply, `renewals` in the
subscription record, the assignment (`operatorFor`), the exclusive slot (code 11, `SlotReserved`), the takeover, `renewMany`, `earnedOf`,
`claimEarned`, `renewalsOf`, `carveOf`, the events and code 10. Tests: `AccessSalesOperators.t.sol`, `AccessSalesRenewals.t.sol`,
`OperatorSet.t.sol`, `OperatorSetGas.t.sol`, `AccessSalesOperatorsInvariant.t.sol`, shared fixture
`packages/creaton-core/test-fixtures/access-operators.json`, gas pins in `AccessSalesGas.t.sol`, `DeploySpike` deploys and checks the
empty list.

**Deviations from this spec, and why.**
1. **The deployed code is over the Ethereum limit.** `AccessSales` is 28,219 bytes runtime (limit 24,576; before this step 23,720) and
   29,876 bytes of creation code. Measured per piece: `renewMany` 365, the four new views 557, the two carve functions 680, the two
   operator-list functions 520, `claimEarned` 178 bytes. Raising the optimizer runs to 20 made it 57 bytes worse. The levers in section 1
   (a lens contract for the views, an immutable list) were estimated, not built, at under 800 bytes together. So the 3.6 KB gap cannot be
   closed by trimming; this is lever 4, an owner decision. I could not ask, so `foundry.toml` carries `code_size_limit = 49152`, marked
   TEMPORARY, and `AccessSales.t.sol` now pins a measured ceiling (28,300) plus a tripwire that fails the day the contract fits. A stock
   anvil or a Sepolia deploy would refuse this build. Options: Robinhood Chain only (its documented limits are far higher, not tested by
   me), or split the views and the carve and list functions into a module (not built).
2. `OperatorSet.apply` is `applyChange` (`apply` is a reserved word in Solidity).
3. The code 10 constant is `RENEW_TOKEN_REFUSED`, not `RENEW_TRANSFER_FAILED`: the existing ABI test bans any name with "transfer". The
   error is still `TransferFailed`.
4. `relayBps` is stored, capped and noticed, but nothing reads it yet (signed buys are the next step).
5. *(Superseded by 16 and 17: `AccessOrders`, `buyFor`, `orders`, `NotOrders`, permits and the TypeScript mirror were built after
   this step.)* Not built here: `AccessOrders`, `buyFor`, `orders`, `NotOrders`, permits and the TypeScript mirror (the JSON fixture
   exists; the mirror does not). The zero-ETH permit and `AccessOrders` guard rows are therefore not tested.
6. The invariant lives in its own file instead of extending the old one.
7. In `OperatorSet.applyChange` the re-check of membership at apply time cannot be reached (one waiting change per address), so no test can
   fail for it; kept as a defence.
8. `renewable` now also runs the assignment and answers as the caller, so it costs more (about 30,100 gas).
9. The size tests changed (see 1). Gas pins moved on purpose: about +110 to +620 for old functions (bigger dispatch table, one more
   field in the record), and new pins for every new function and for `OperatorSet`.

**Guard-break checks.** 52 breaks were made one at a time on the production line, the suite run, then the line restored: 49 were seen red.
Three were not: breaking `unpausedAt` into the slot end as `max(paidUntil, unpausedAt)` (equivalent code, since `unpausedAt` is never in
the future; the break the spec names, `unpausedAt + OPERATOR_SLOT`, is red); dropping zero-first in `claimEarned` alone (the lock is a
second defence; both together are red); dropping the apply-time re-check in `OperatorSet` (unreachable, item 7).

**Not tried.** A real chain, a real wallet, an anvil deploy, the real USDG token, Nitro sequencer ordering, the real size limits of
Robinhood Chain, an oversized-initcode break (no `AccessOrders` exists yet), an outside audit.


## 16. Built, B2 signed buy

Built in `contracts/seal` (not committed; the lead commits). 551 tests pass in the whole seal suite (490 after B1; `forge fmt` clean; the
`AccessOrders*` suites also run once with `--isolate`: 49 pass and the 12 gas pins skip, as designed).

**What exists.** `src/AccessOrders.sol` (the order, `fill`, `invalidateNonces`, `hashOrder`, `nonceWord`; OZ `EIP712` "Creaton Orders" "1",
`SignatureChecker` for accounts and ERC-1271), `src/AccessOrderTypes.sol` (`Purchase` and the four kind constants), and in
`AccessSales.sol`: `orders` (immutable, `new AccessOrders(address(this), dollar)` at the end of the constructor body), `buyFor` (only
`orders`; `NotOrders`), `ROLE_RELAYED = 3`, and the four buys rewritten as one private body each that the public buy and `buyFor`
share (payer and relayer are arguments). The relayer's slice (`relayBps`, 0 at launch) is now read: `_accrue` takes `relayBps` for role
3 and `renewBps` for roles 1 and 2, out of the platform's part, and writes nothing when the slice is 0. Tests: `AccessOrders.t.sol`
(48), `AccessOrdersGas.t.sol` (13), mocks in `AccessOrdersMocks.sol` (`PermitDollar` with both permit forms and a zero-value permit,
`Wallet1271`), a `_newDollar()` hook in `AccessSalesFixture.sol`, `DeploySpike` writes and checks `orders`, `buyFor` added to the ABI
and gas-pin lists on purpose.

**Sizes (measured at the end of the step only, not after each sub-step as 1 asks).** `AccessSales` runtime 28,219 to **30,842** bytes
(+2,623: four bodies shared by two entry points, `buyFor`, the extra arguments); creation code 29,876 to **37,744** (limit 49,152; the
test keeps 48,000), of which `AccessOrders` is 5,152 (its own runtime 4,533). Still over EIP-170 and still lever 4 (owner decision);
`code_size_limit = 49152` stays TEMPORARY. The runtime ceiling in `AccessSales.t.sol` is now 30,900. Levers 1 to 3 were not tried here.

**Deviations from this spec, and why.**
1. New error `BadKind` (an unknown `p.kind` reaching `buyFor`). The spec has no error for it; `AccessOrders` never sends one, but a
   catch-all branch that buys something is worse than a refusal, and it is testable with `vm.prank(orders)`.
2. `fill` stores no order hash and `invalidateNonces` takes `(word, mask)` as specified; `hashOrder` returns the full EIP-712 digest.
3. `AccessOrders` also exposes `ORDER_TYPE`, `ORDER_TYPEHASH`, `MAX_TTL`, `sales`, `token` and OZ's `eip712Domain()` (wallets and the
   TypeScript mirror read them).
4. Kind 3 (subscribe) uses the payer as the subscriber and ignores `Purchase.to` inside `buyFor`; `AccessOrders` already forces
   `to == buyer`.
5. The vectors of 8.6 are filled on a copy of the code etched at `0x1000...0001`; since `sales.orders()` is another address, the
   untampered vectors end in `NotOrders` (after the signature check), which is how the test proves the signatures are accepted. A full
   buy is covered by orders signed in the test with the same key.
6. The buy wrappers now cost 73 (`buyItem`, `buyPass`, `subscribe`) to 192 (`giftMonths`) more gas; their pins were moved to the new
   measured numbers. Deploy costs 1.47M more (7,240,806). New pins: `fill` (item, pass, subscribe, gift, permit applied, permit
   skipped, ERC-1271) 151,006 to 221,150, `invalidateNonces` 29,170, `buyFor` 138,297 to 142,933, all with `PermitDollar`, which reads
   more slots than a real dollar, so they are upper estimates.
7. *(Superseded by 17: the ABIs are regenerated and `--check` passes.)* The generated TypeScript ABI files
   (`access-sales-abi.generated.ts` and the new targets) are not regenerated: that is the TypeScript step (11), and B1 left it stale too.
8. Not built: the relayed `Earned` is not in the invariant file (the fuzz test `testFuzz_theRelayedPartsAlwaysAddUpToThePrice`
   and the equality in the relay test cover the sum instead).

**Guard-break checks (each on the named line, the suite run, the line restored; all red unless said).** `Expired`, `DeadlineTooFar`,
buyer/`to` zero, item/pass/subscribe/gift field rules and the unknown-kind branch (these five are caught only by the per-field tamper
table), `NonceUsed`, nonce marking, the signature check, permit raise-only, permit deadline `<=` order deadline, the relayer passed to
`buyFor`, `invalidateNonces`, the struct hash without `to`, the domain version, two fields swapped in the type string, `NotOrders`, the
`BadKind` branch, `whenNotPaused` on `buyFor`, pulling from `msg.sender` instead of the payer, the relay slice using `renewBps`, the
relay slice not taken out of the platform part, `orders` bound to a wrong sales or token address, the subscribe ceiling, the subscriber
as the relayer, the allowance check in `_renewState` (zero-ETH stop; red as code 10 instead of 9), and the 20 KB constant in
`AccessOrders` (the initcode test goes red; the first attempt with an unused `keccak256(hex"...")` stayed green because the compiler
folds it, so a public constant was used). **Not breakable (equivalent):** the `p.signature.length != 0` test in step 5 only saves the
token call, since a zero-value or empty permit changes nothing observable; no test depends on it, and none is claimed. The
"documentation test, not a guard" rows (chain and contract binding, high-s, zero signer in the library, cancel leaves the permit) are
labelled so and not counted.

**Not tried.** A real chain, a real wallet (how the typed order shows in one), an anvil deploy of the pair, the real USDG (its
permit selectors, a zero-value permit, freeze and pause), Nitro sequencer clock and ordering, the real size limits of Robinhood Chain,
an outside audit, `access-orders.ts` and the other TypeScript files, the keeper (untouched), gas of a real transaction (calldata and
21,000 not added), a `relayBps` above 0 on a deployed pair, ERC-6492 wallets (not supported by design).

## 17. Built, B3 core support

All new files are in `packages/creaton-core`. Nothing is committed. `contracts/pot`, `PlanAccess.sol`, `access-copy.ts`,
`video-session.ts`, the wallet files, `pot-copy.ts`, `web/`, `crates/` and the keeper scripts are untouched.

**What was built.**
- `src/storage/access-operators.ts`: the mirror of the assignment formula and the window (seed, pick, slot, takeover, who earns
  what, the carve and the clamp). The same vectors as the Solidity tests, read from `test-fixtures/access-operators.json`.
- `src/storage/access-operators-read.ts`: read helpers (carve, list, earned, renewals, who may renew now, a plan cross-checked
  against the TypeScript rule) and the call builders for `renew`, `renewMany` (1 to 50) and `claimEarned`.
- `src/storage/access-orders.ts`: the typed order, its checks (the same as the contract's field rules), the digest, the typed data
  for the wallet, nonce helpers, the raise-only permit, the zero-value "stop renewals" permit, and the bytes the relayer sends.
  The deadline always comes from chain time, never the device clock. Vectors in `test-fixtures/access-orders.json`, made with
  `cast`; the Solidity test `AccessOrders.t.sol` reads the same file (3 tests added there).
- `src/storage/access-orders-copy.ts` and `src/storage/access-sales-error-words.ts`: plain words for the new errors, the window,
  the fee, the stop-renewals control and the operator explainer.
- `operator-set-abi.generated.ts`, `access-orders-abi.generated.ts` and a regenerated `access-sales-abi.generated.ts`
  (`scripts/seal-app-abi.mjs` has two new targets; `--check` passes).

**Deviations, with reasons.**
- `renewalRole` returns `{code, role, earner}` and not only a role or "refused", because the screen also needs the reason (codes
  4, 5 and 11) in plain words.
- Added beyond the list in section 11: `isAllowedCarve`, `relayPartition`, `rotation`, `firstFreeNonce`, `orderAllowanceNeeded`,
  `fillCalldata`, `recoverOrderSigner`, `readRenewalPlan` and the call builders. Each is needed by a screen or by a test.
- The four new errors of `AccessSales` (`SlotReserved`, `TransferFailed`, `NotOrders`, `BadKind`) have their sentences in
  `access-sales-error-words.ts`, not in `access-copy.ts`, because that file is off limits in this wave. **Open item for the lead (still open after 18):**
  add `...SALES_ERROR_WORDS` to the `ERROR_WORDS` table of `access-copy.ts`. Until then four tests in `access-copy.test.mjs` fail
  (the walk of the regenerated ABI names those four errors as having no words).
- Edited outside "new files only": `scripts/seal-app-abi.mjs` (two targets), three tests added to `contracts/seal/test/AccessOrders.t.sol`
  (an untracked B2 file), and `test-fixtures/access-operators.json` (B1's file) was reformatted by biome, whitespace only.
- The TypeScript mirror assumes the launch list (equal weights, at most 32). It does not mirror a failing or hostile set.
- `readRenewableAs` needs a read call that passes `from`; the existing three-argument shape is used.
- `recoverOrderSigner` is for accounts only (no ERC-1271 or smart-wallet signatures).

**Not done or not tried.** A real chain or wallet (how the typed order shows), the real USDG (permit selectors, zero-value permit,
freeze and pause), Robinhood size limits and gas, the Nitro sequencer clock, the wallet layer that reads `chainNow` from the latest
block, ERC-1271, an outside audit. The keeper is untouched.

## 18. Review-fix round: what changed, and what was not tried in any step

**Fixed (each with a test that fails without the fix; the line was broken once, seen red, restored).**
- *Deploy on a real node.* The deploy script did not work on a stock chain: forge's `code_size_limit` reaches only its own VM, so
  `forge script --broadcast` stopped at "`Unknown3` is above the contract size limit (30842 > 24576)", and a stock anvil failed the
  transaction. `scripts/seal-deploy-size.mjs` now holds the two flags (`--code-size-limit 49152` for anvil and for `forge script`);
  both proof scripts and the TRY-IT recipe use them; `scripts/seal-deploy-size.test.mjs` deploys `DeploySpike` on a real anvil with
  them (it lands, `AccessSales` is over 24,576), shows that either flag missing fails, and reads the two scripts and TRY-IT for the
  flags. Run by `just seal-deploy-test` and a step in the `forge-seal` CI job. Broken: the forge flag dropped (red), the flag
  dropped from one proof script (red). **The deploy fails on any chain with the stock limit.**
- *The strict size test is back*, `test_theDeployedCodeFitsTheLimitWithRoomForTheLaterSteps` (under 24,576 and under 24,000), but starts with
  `vm.skip(true, "owner decision pending: ...")`, shown as skipped in every run. Breaking the skip line makes it red (30842 >= 24576). The
  measured ceiling (30,900) and the tripwire stay until the owner decides.
- *`invalidateNonces`*: a test that fills nonce 5, then cancels bits 9 and 10 in two calls and asserts bits 5, 9 and 10 are all set and
  both orders give `NonceUsed`. Broken `|=` to `=`: red.
- *A relayed pass pays the relay slice* (role 3). Broken (`address(0)` for the relayer in the pass branch of `buyFor`): red.
- *The gift field rule* (`number | scope` must be 0): two rows in the tamper table (Solidity) and one in the TypeScript test. Broken: red on
  both sides.
- *The two permit forms*: `expectCall` proves a 65-byte signature uses (v, r, s) and a wallet's longer signature uses the bytes form, and
  two new test dollars that offer only one form show a wrong branch fails on such a token. Broken (`sig.length == 65 && false`): red in
  three tests. The bytes-form selector on the real USDG is still only assumed.
- *Shared JSON binds Solidity*: `AccessOrders.t.sol` reads `nonces.rows` (a fill and a cancel set exactly that word and bit); the
  renewal edge table now checks the role digit of each earner through the `Earned` event. Broken: word layout `>> 9` (red), `A:1` to `A:2` in
  the file (red), a bit in the file (red).
- *Gas pins*: the operator pin tests now assert the earner was credited (and the renewal happened, code 0 for `renewMany`); a test reads the
  compiled ABI and fails if any of the four `buyFor` pin tests is missing. Broken: earning skipped (4 pin tests red), a `buyFor` pin deleted (red).
  The pin numbers did not move.
- Stale text: the foundry.toml comment and the `_about` of `access-operators.json`; `packages/creaton-core/biome.json` excludes the two new generated ABI
  files (`biome check` has no errors now); the chain document, the status and size of this document, the MPP claims (8.1) and the pause
  runbook cross-link.
- **Not fixed here, by design:** the four failing `access-copy` tests. The fix is the one line in the Current state box; `access-copy.ts` is a
  file wave 2 also changes. Checked: with the spread added on a scratch copy the 22 tests of the two copy files pass; reverted.

**Not tried, in any step (the one list).**
- No real chain, no real wallet (how the typed order and the permit show), no outside audit.
- No deploy on Robinhood Chain or its testnet. The only deploy done is on a local anvil (the new test), with the size flags.
- No real USDG: its permit selectors (the bytes form), a zero-value permit, pause and freeze, and the `permit` of a smart wallet.
- The size limits on the chain (96 KB runtime, 192 KB initcode) were not proved by a real deploy, nor `eth_estimateGas` on a creation.
- Nitro sequencer ordering and the chain clock against a real clock.
- The keeper (`scripts/access-keeper*.mjs`) is untouched; wave 3b adapts it. `web/` and `crates/` are untouched, so the `DeploySpike` run in
  `plan_keys.rs` (listed in the Current state box) was not changed and not run.
- A `relayBps` above 0 on a deployed pair; ERC-6492 wallets; ERC-1271 in the TypeScript mirror.
- x402 was not read beyond what the MPP file says about it.
- **Guard-break checks, on which code.** The 52 breaks of section 15 and the breaks of section 16 were made at the time of B1 and B2.
  They were **not rerun** on the final code (after the signed buy changed the buy bodies, after B3, and after this round). The source
  files `AccessSales.sol` and `AccessOrders.sol` did not change in this round, so those results are likely to hold, but this is not shown. Only
  the breaks named in the list above were made on the final tree. The size ceilings and gas pins moved again in B2 after B1's checks.
