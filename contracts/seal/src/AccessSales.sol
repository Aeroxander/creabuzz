// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {SafeERC20} from "oz5/token/ERC20/utils/SafeERC20.sol";
import {ILauncherPlans, PlanAccess} from "./PlanAccess.sol";
import {IOperatorSet} from "./IOperatorSet.sol";
import {AccessOrders} from "./AccessOrders.sol";
import {KIND_ITEM, KIND_PASS, KIND_SUBSCRIBE, KIND_GIFT, Purchase} from "./AccessOrderTypes.sol";

/// @notice The parts of the Launcher the sales contract reads besides `projectByKey`: the dollar new projects are born with,
/// and the registry of Pairs (two-signer runners) it made.
interface ILauncherSales {
    /// @notice The platform settings new projects are born with (`Launcher.platform`); only the dollar is read here.
    function platform()
        external
        view
        returns (address quote, address platformFeeTo, uint16 feeBps, uint32 unit, uint128 agentUsd);

    /// @notice True for a Pair this Launcher made.
    function isPair(address who) external view returns (bool);
}

/// @notice The parts of a plan's Treasury the sales contract reads.
interface ITreasurySales {
    /// @notice The dollar the project counts in.
    function quote() external view returns (address);

    /// @notice The address that runs the project: one person, or a Pair.
    function runner() external view returns (address);

    /// @notice How many times the runner seat has changed hands. A seat that moved on is a different seat.
    function agentEpoch() external view returns (uint256);

    /// @notice Add outside money to the pot (approve first); it arrives evenly over one time unit and belongs to the pot's
    /// holders pro rata.
    function addRevenue(uint256 amount) external;

    /// @notice The least `addRevenue` takes.
    function MIN_REVENUE() external view returns (uint256);
}

/// @notice The total of a Share or Team Share token.
interface ISalesSupply {
    /// @notice Everything minted and not burned.
    function totalSupply() external view returns (uint256);
}

/// @notice The two signers of a Pair.
interface ISalesPair {
    /// @notice The first signer.
    function first() external view returns (address);

    /// @notice The second signer.
    function second() external view returns (address);
}

/// @title AccessSales
/// @notice The paywall key servers ask for posts that are for sale (docs/next-version/ACCESS-AND-PAYMENTS.md). One rule
/// decides who may be given a key: `hasAccess(user, id)`. The registry of items (the posts a plan has put up, numbered by
/// this contract in order), the rule for free items, bought items, passes, subscriptions, backers (read from `PlanAccess`,
/// never copied) and the plan's own team, the money for single items, passes and subscriptions (price, the fixed split,
/// accrual, `claim` and `sweep`), and the owner's few powers: pause, a split change and a new sink with 14 days' notice (and
/// hard caps), and a two-step hand-over of the owner's key. A project run by two people (a Pair) may sell too, with one
/// signer acting alone only in the safe direction (see "A Pair-run plan" below).
/// @dev A plan is a pot project named by its Launcher key. A content id is 36 bytes: the plan key, then a big-endian
/// uint32 `tail`. The top bit of the tail is the kind: 0 is a period `p = tail` (as in `PlanAccess`), 1 is an item
/// `n = tail & 0x7fffffff`. This contract is the only reader of that bit on chain. It answers false, never reverts, for
/// any malformed or unknown id, whatever the callee does.
///
/// Backers stay `PlanAccess`'s business: a period id is passed through to it (when the plan's period switch is on), and an
/// item flagged "backers get this free" is asked as the period it was published in, so `checkIn` and `lookback` mean
/// exactly what BACKING-HISTORY.md says.
///
/// Money. A buy takes the price from the payer in one `transferFrom` (checked by the balance before and after: it must
/// match to the unit) and then only writes numbers: the price is split into four parts that add up to it exactly and
/// each part is **accrued**, never pushed. The platform, key keepers' and storage keepers' parts go into three shared
/// buckets that `sweep` empties into their sinks; the creator's part goes into the plan's `owed`, which `claim` empties
/// into the project's pot (`Treasury.addRevenue`, so the money belongs to the pot's holders pro rata) or, if the runner
/// chose one, to an address. Nobody can be paid out in a buy, so no recipient can block a sale. The contract's dollar
/// balance is always at least the sum of what is owed and held in the buckets.
///
/// Passes. A pass is a one-time buy of a reach, bound to the address that holds it: "so far" (every post published by the
/// moment of the buy, the same second included), "so far plus the next 12 months" (and every post published in the 365 days
/// after the buy, the last second included) or "forever". The reach is by time, one rule for items (their publish time) and
/// for periods (their start). Every buy takes `to`, so a pass can be a gift; there is no function that moves a pass, a
/// post or a payment to another address, and none that gives money back.
///
/// Subscriptions. A subscription is 30 days at the plan's monthly price, paid from the subscriber's own wallet by a
/// standing allowance. One number per subscriber, `paidUntil`, decides access (`paidUntil > now`); every payment (sign-up,
/// renewal, gift) moves it forward from the later of itself and now, and nothing moves it back, so prepaid days are never
/// lost and days nobody could watch are never charged. `cancel` only switches renewal off: access stays to `paidUntil`
/// and nothing is refunded. `renew` may be called by anyone, once per cycle, from 3 days before `paidUntil` to 7 days after
/// it (later after a pause), and never pulls more than the subscriber's `maxPrice` or their allowance.
///
/// The owner. One key (two-step hand-over) can pause new sales and renewals, change the split and change a bucket's sink,
/// the last two only after `SPLIT_NOTICE` (14 days) and only inside the hard caps. A split change never touches a sale
/// already made (the parts are written at the sale), and a buyer's `maxCutBps` stops a sale at a higher cut. The owner
/// cannot touch access, a plan's prices, a plan's payout address or what a plan has earned.
///
/// A Pair-run plan. A Pair (two signers, made by the Launcher) can call only the Treasury or the Launcher, so it cannot
/// call this contract itself; either of its two signers acts as the seller instead. One signer alone acts at once only in
/// the safe direction: raise a price, mark a post not for sale, switch an offer off, publish a post as not for sale, switch
/// "backers get this free" for periods or for a post. A change that gives value away (lower a price, mark a post free,
/// offer a new pass or the subscription, open a post for sale) is queued for `PRICE_NOTICE` (14 days); either signer can
/// cancel it in that time (`cancelPending`) and anyone can apply it once the time has run out (`applyQueued`). One change
/// waits per plan; a newer one replaces it and restarts the notice. The payout address stays with the runner alone: a Pair
/// has none, so its money goes into the pot.
contract AccessSales {
    using SafeERC20 for IERC20;

    /// @notice A post that is for sale, as the plan put it up. One storage slot.
    struct Item {
        /// @dev The block time of the publishing call: it cannot be backdated.
        uint64 publishedAt;
        /// @dev Price in the smallest unit of the dollar; zero means not sold on its own.
        uint64 price;
        /// @dev `FLAG_FREE | FLAG_BACKERS_FREE | FLAG_NOT_FOR_SALE`.
        uint8 flags;
    }

    /// @notice One post of a batch.
    struct ItemIn {
        /// @dev Price in the smallest unit of the dollar; zero, or between `MIN_PRICE` and `MAX_PRICE`.
        uint64 price;
        /// @dev `FLAG_FREE | FLAG_BACKERS_FREE | FLAG_NOT_FOR_SALE`.
        uint8 flags;
        /// @dev The sha256 of the lock file of this post; never zero.
        bytes32 lockHash;
        /// @dev The sha256 of the list file of this post; never zero, and never changes.
        bytes32 listHash;
    }

    /// @notice The lock of an item: the sha256 of its lock file and of its list file, both written with the item. The list
    /// hash never changes; the lock hash changes only through `queueLock` and `applyLock` (14 days' notice). Both files are
    /// public (a lock holds no secret): the hash is what lets a first-time buyer know that the file they fetched belongs to
    /// this item and this list.
    struct ItemLock {
        bytes32 lockHash;
        bytes32 listHash;
    }

    /// @dev A lock change waiting for its notice. `seat` is the runner seat it was queued in (like `Queued`).
    struct QueuedLock {
        bytes32 lockHash;
        uint64 due;
        uint64 seat;
    }

    /// @notice What a pass reaches.
    enum Scope {
        /// @dev Every post published by the moment of the buy (the same second included).
        SoFar,
        /// @dev Every post published by the moment of the buy, and every post published in the 365 days after it (the
        /// last second included).
        SoFarPlusYear,
        /// @dev Every post, now and in future.
        Forever
    }

    /// @notice The three pass prices of a plan, in the smallest unit of the dollar; zero means that scope is not offered.
    /// One storage slot.
    struct PassPrices {
        /// @dev Price of `Scope.SoFar`.
        uint64 soFar;
        /// @dev Price of `Scope.SoFarPlusYear`.
        uint64 soFarPlusYear;
        /// @dev Price of `Scope.Forever`.
        uint64 forever;
    }

    /// @notice The passes one address holds on one plan: the block time of each buy, zero for a scope never bought. One
    /// storage slot.
    struct Pass {
        /// @dev When `Scope.SoFar` was last bought.
        uint64 soFarAt;
        /// @dev When `Scope.SoFarPlusYear` was last bought.
        uint64 yearAt;
        /// @dev When `Scope.Forever` was bought (once only).
        uint64 foreverAt;
    }

    /// @notice One person's subscription to one plan. One storage slot.
    struct Subscription {
        /// @dev Access lasts while `paidUntil > now`. Only ever moves forward.
        uint64 paidUntil;
        /// @dev The most one renewal may pull, in the smallest unit; set by the person.
        uint64 maxPrice;
        /// @dev Whether `renew` may pull. `cancel` clears it; `subscribe` and `resume` set it. Gifts never touch it.
        bool renewing;
        /// @dev How many times `renew` or `renewMany` has renewed it: the turn counter of the round robin (`renewals`
        /// is read before a renewal adds one). Never moved by `subscribe`, `giftMonths` or `resume`.
        uint32 renewals;
    }

    /// @notice The slices of the platform's own part that can be earned by whoever does the work, with the change that waits.
    /// One storage slot. Both are slices of `Split.platformBps` and are never added to anything: a buyer's `maxCutBps` and the
    /// creator's side do not move when they change.
    struct Carve {
        /// @dev The renewal operator's slice, in basis points of the price, taken from the platform's part when an operator
        /// pulls a renewal.
        uint16 renewBps;
        /// @dev The relayer's slice (for a signed buy submitted by someone else); kept and capped here, used by the signed
        /// buys that come in a later step.
        uint16 relayBps;
        /// @dev The `renewBps` that waits.
        uint16 nextRenewBps;
        /// @dev The `relayBps` that waits.
        uint16 nextRelayBps;
        /// @dev When the owner may apply the waiting pair; zero when none waits.
        uint64 due;
    }

    /// @notice One renewal of a batch.
    struct RenewItem {
        /// @dev The plan's Launcher key.
        bytes32 plan;
        /// @dev Whose subscription to renew.
        address subscriber;
    }

    /// @dev What a batch has learned about the caller: whether the operator set was asked whether the caller is on the list,
    /// and the answer. Lives in memory for one transaction.
    struct Memo {
        bool asked;
        bool isOperator;
    }

    /// @notice A plan's monthly price and the rise waiting to apply. One storage slot.
    struct SubscriptionTerms {
        /// @dev The price in force until `pending` is due; zero means no subscription is offered.
        uint64 price;
        /// @dev A higher price that applies from `pendingAt`; zero when none waits.
        uint64 pending;
        /// @dev The block time the pending price starts to apply (inclusive).
        uint64 pendingAt;
    }

    /// @notice The three parts taken from every sale, in basis points of the price. The creator's side is what is left.
    struct Split {
        /// @dev Creaton's part.
        uint16 platformBps;
        /// @dev The key keepers' part.
        uint16 keyBps;
        /// @dev The storage keepers' part.
        uint16 storageBps;
    }

    /// @notice Where each bucket is swept to. Zero means "none yet".
    struct Sinks {
        /// @dev Any address.
        address platform;
        /// @dev A contract (the key network's pay-in); must be set before `Split.keyBps` is non-zero.
        address key;
        /// @dev A contract (the storage network's pay-in); must be set before `Split.storageBps` is non-zero.
        address storageKeepers;
    }

    /// @notice The three shared buckets of operators' money, in one slot.
    struct Pools {
        /// @dev Creaton's accrued part.
        uint80 platform;
        /// @dev The key keepers' accrued part.
        uint80 key;
        /// @dev The storage keepers' accrued part.
        uint80 storageKeepers;
    }

    /// @notice The three buckets.
    enum Bucket {
        Platform,
        Key,
        Storage
    }

    /// @dev A split change that waits for its notice. `due` is zero when none waits.
    struct SplitChange {
        uint16 platformBps;
        uint16 keyBps;
        uint16 storageBps;
        uint64 due;
    }

    /// @dev A new sink that waits for its notice. `due` is zero when none waits (the sink itself may be zero: "none").
    struct SinkChange {
        address sink;
        uint64 due;
    }

    /// @dev The one change a Pair signer has queued on a plan: `kind` is `QUEUED_ITEM` (`target` is the item, `a` the price,
    /// `b` the flags), `QUEUED_PASSES` (`a`, `b` and `c` the three prices, `KEEP` for one that is not part of the change) or
    /// `QUEUED_SUBSCRIPTION` (`a` the monthly price). It counts only in the runner seat it was queued in. `due` is zero when
    /// nothing waits.
    struct Queued {
        uint64 due;
        uint64 seat;
        uint32 target;
        uint8 kind;
        uint64 a;
        uint64 b;
        uint64 c;
    }

    /// @dev Where one plan's creator side goes. `to` counts only while `setBy` is still the runner and `setSeat` still the
    /// seat's count (`Treasury.agentEpoch`): after a hand-over it is as if no address were set.
    struct Payout {
        address to;
        address setBy;
        uint256 setSeat;
        address pendingTo;
        address pendingBy;
        uint256 pendingSeat;
        uint64 pendingAt;
    }

    /// @notice A content id is a 32-byte plan key and a 4-byte tail.
    uint256 public constant CONTENT_ID_LENGTH = 36;
    /// @notice The top bit of the tail: set for an item, clear for a period.
    uint32 public constant ITEM_BIT = 0x80000000;
    /// @notice Anyone may open the item.
    uint8 public constant FLAG_FREE = 1;
    /// @notice People who back the plan open the item free (as the period it was published in).
    uint8 public constant FLAG_BACKERS_FREE = 2;
    /// @notice The item is not sold on its own (it stays reachable by the other ways).
    uint8 public constant FLAG_NOT_FOR_SALE = 4;
    /// @notice The lowest non-zero price: 0.10 dollar with 6 decimals.
    uint64 public constant MIN_PRICE = 100_000;
    /// @notice The highest price: 1,000,000 dollars with 6 decimals.
    uint64 public constant MAX_PRICE = 1_000_000_000_000;
    /// @notice The most posts one `publishItems` call may carry.
    uint256 public constant MAX_BATCH = 50;
    /// @notice The most any one of the three parts may be: 10%.
    uint16 public constant MAX_PART_BPS = 1000;
    /// @notice The most the three parts may add up to: 20%, so the creator's side is never under 80%.
    uint16 public constant MAX_CUT_BPS = 2000;
    /// @notice Basis points in the whole.
    uint16 public constant BPS = 10_000;
    /// @notice How long a split change or a new sink waits before the owner can apply it.
    uint64 public constant SPLIT_NOTICE = 14 days;
    /// @dev A queued change of kind: an item's price and flags.
    uint8 internal constant QUEUED_ITEM = 1;
    /// @dev A queued change of kind: the prices of the three passes.
    uint8 internal constant QUEUED_PASSES = 2;
    /// @dev A queued change of kind: the subscription's monthly price.
    uint8 internal constant QUEUED_SUBSCRIPTION = 3;
    /// @dev In a queued change of passes, the price of a pass that is not part of the change.
    uint64 internal constant KEEP = type(uint64).max;
    /// @notice How long a new payout address waits before it counts.
    uint64 public constant PAYOUT_NOTICE = 7 days;
    /// @notice How far past the buy a "so far plus the next 12 months" pass reaches.
    uint64 public constant PASS_WINDOW = 365 days;
    /// @notice How long one paid month of a subscription lasts.
    uint64 public constant SUB_PERIOD = 30 days;
    /// @notice How long before `paidUntil` a renewal may be pulled.
    uint64 public constant RENEW_EARLY = 3 days;
    /// @notice How long after `paidUntil` (or after the last unpause, if later) a renewal may still be pulled.
    uint64 public constant RENEW_LATE = 7 days;
    /// @notice The notice a subscription price rise gives before it applies.
    uint64 public constant PRICE_NOTICE = 14 days;
    /// @notice The most months one gift may carry.
    uint8 public constant MAX_GIFT_MONTHS = 12;
    /// @notice How far ahead of now `paidUntil` may be pushed by one payment.
    uint64 public constant MAX_PREPAID = 365 days;

    /// @notice `why` answer: no access.
    uint8 public constant REASON_NONE = 0;
    /// @notice `why` answer: the item is free.
    uint8 public constant REASON_FREE = 1;
    /// @notice `why` answer: the item was bought or gifted.
    uint8 public constant REASON_BOUGHT = 2;
    /// @notice `why` answer: a pass covers it.
    uint8 public constant REASON_PASS = 3;
    /// @notice `why` answer: the subscription is paid up.
    uint8 public constant REASON_SUBSCRIPTION = 4;
    /// @notice `why` answer: the person backs the plan.
    uint8 public constant REASON_BACKING = 5;
    /// @notice `why` answer: the person runs the plan (or is one of the two signers of its Pair runner).
    uint8 public constant REASON_SELLER = 6;

    /// @notice `renewable` answer: a renewal would go through.
    uint8 public constant RENEW_OK = 0;
    /// @notice `renewable` answer: new sales and renewals are paused.
    uint8 public constant RENEW_PAUSED = 1;
    /// @notice `renewable` answer: this person never subscribed to this plan.
    uint8 public constant RENEW_NO_SUBSCRIPTION = 2;
    /// @notice `renewable` answer: renewal is switched off (cancelled, or never switched on after a gift).
    uint8 public constant RENEW_NOT_RENEWING = 3;
    /// @notice `renewable` answer: the window has not opened.
    uint8 public constant RENEW_TOO_EARLY = 4;
    /// @notice `renewable` answer: the window has closed.
    uint8 public constant RENEW_TOO_LATE = 5;
    /// @notice `renewable` answer: the plan no longer offers a subscription.
    uint8 public constant RENEW_NOT_OFFERED = 6;
    /// @notice `renewable` answer: the price is above what the subscriber agreed to.
    uint8 public constant RENEW_PRICE_ABOVE_MAX = 7;
    /// @notice `renewable` answer: the subscriber holds fewer dollars than the price.
    uint8 public constant RENEW_BALANCE_TOO_LOW = 8;
    /// @notice `renewable` answer: the subscriber's allowance is below the price.
    uint8 public constant RENEW_ALLOWANCE_TOO_LOW = 9;
    /// @notice `renewMany` answer, and `renewable` never says it: the token refused to move the subscriber's dollars (a
    /// frozen or blocked address, or a token that is stopped). Nothing was written.
    uint8 public constant RENEW_TOKEN_REFUSED = 10;
    /// @notice `renewable` answer: the first day of the window belongs to the operator whose turn it is (`operatorFor`); only
    /// that operator and the subscriber may renew in it.
    uint8 public constant RENEW_RESERVED = 11;
    /// @notice How long before the window's first day ends the exclusive slot of the assigned operator lasts.
    uint64 public constant OPERATOR_SLOT = 1 days;
    /// @notice How long before `paidUntil` the exclusive slot ends and the takeover opens (`RENEW_EARLY - OPERATOR_SLOT`).
    uint64 public constant TAKEOVER_BEFORE = 2 days;
    /// @dev The gas given to each question to the operator set.
    uint256 internal constant SET_GAS = 100_000;
    /// @notice `Earned` role: the operator whose turn it was, renewing in its slot.
    uint8 public constant ROLE_SLOT = 1;
    /// @notice `Earned` role: an operator renewing after the slot (takeover or late).
    uint8 public constant ROLE_TAKEOVER = 2;
    /// @notice `Earned` role: a relayer that submitted a buyer's signed order (`buyFor`), when the relayer's slice is not zero.
    uint8 public constant ROLE_RELAYED = 3;

    /// @notice The Launcher whose projects are the plans.
    ILauncherPlans public immutable launcher;
    /// @notice The backing rule this contract reads.
    PlanAccess public immutable planAccess;
    /// @notice The one dollar this contract counts in: the Launcher's dollar when it was deployed. A plan whose Treasury
    /// counts in another dollar is refused.
    address public immutable quote;
    /// @notice Seconds in one period, read once from `planAccess` (where it is immutable).
    uint64 public immutable periodSeconds;
    /// @notice The signed-buy contract this one created (`AccessOrders`): the only caller of `buyFor`. Bound to this contract
    /// and its dollar for good.
    address public immutable orders;

    /// @notice The platform's own key: it pauses, changes the split and the sinks, and hands its key over. Nothing it holds
    /// can touch access, a plan's prices, a plan's payout address or what a plan has earned.
    address public owner;

    /// @notice Whether new sales, renewals, gifts and publishing are stopped. `hasAccess`, `claim`, `sweep`, `cancel`,
    /// `resume` and every price change keep working.
    bool public paused;

    /// @notice The block time of the last unpause, zero if never. A renewal window that closed during a pause stays open
    /// until this plus `RENEW_LATE`, so a pause never ends a subscription by itself.
    uint64 public unpausedAt;

    /// @notice How many items a plan has put up; the next one gets this number.
    mapping(bytes32 plan => uint32) public itemCount;

    mapping(bytes32 plan => mapping(uint32 number => Item)) private _items;

    /// @dev The period switch is stored as its inverse, so a plan nobody wrote anything for has backers ON, which is what
    /// `PlanAccess` alone gave before this contract existed: a re-sealed or new period never locks backers out.
    mapping(bytes32 plan => bool) private _periodBackersOff;

    /// @dev "Bought or gifted": bit `number & 255` of word `number >> 8`, per plan and person (the pattern PlanAccess uses).
    mapping(bytes32 plan => mapping(address user => mapping(uint256 word => uint256))) private _bought;

    /// @dev The prices of the three passes, per plan.
    mapping(bytes32 plan => PassPrices) private _passPrices;

    /// @dev The passes a person holds, per plan. Written only by `buyPass`, and only forward in time.
    mapping(bytes32 plan => mapping(address user => Pass)) private _passes;

    /// @notice The address the owner offered the key to; it becomes the owner when it calls `acceptOwner`. Zero when none.
    address public pendingOwner;

    /// @dev A plan's monthly price and the rise that waits.
    mapping(bytes32 plan => SubscriptionTerms) private _subTerms;

    /// @dev Subscriptions, per plan and person. `paidUntil` only ever moves forward.
    mapping(bytes32 plan => mapping(address user => Subscription)) private _subs;

    /// @dev What the plan's creator side has earned and not yet claimed.
    mapping(bytes32 plan => uint128) private _owed;

    mapping(bytes32 plan => Payout) private _payout;

    /// @notice The change a Pair signer queued on `plan`: when anyone may apply it (`due`), the runner seat it counts in,
    /// the item it is for, its `QUEUED_*` kind (zero when none waits) and its values (`QUEUED_ITEM` is 1: price and flags;
    /// `QUEUED_PASSES` is 2: the three prices, `KEEP` (2^64 - 1) for one that is not part of it; `QUEUED_SUBSCRIPTION` is 3:
    /// the monthly price). A change queued in a runner seat that has moved on is still shown, and `applyQueued` refuses it.
    mapping(bytes32 plan => Queued) public queued;

    Split private _split;
    SplitChange private _pendingSplit;
    /// @dev Where each bucket is swept to, indexed by `Bucket`; zero means none yet.
    address[3] private _sinks;
    /// @notice The sink the owner proposed for each bucket (`Bucket` 0, 1 and 2) and when it may be applied; `due` is zero when
    /// none waits (a proposed sink of zero, "none", shows a non-zero `due`).
    SinkChange[3] public pendingSinks;
    Pools private _pools;

    /// @dev The operator slices and the pair that waits.
    Carve private _carve;

    /// @notice The list of renewal operators (`IOperatorSet`), or zero for none. Replaced by the owner with 14 days' notice.
    address public operators;

    /// @notice The set the owner proposed and when it may be applied; `due` is zero when none waits (a proposed set of
    /// zero, "none", shows a non-zero `due`).
    SinkChange public pendingOperators;

    /// @dev What each renewal operator (and each relayer of a signed buy) has earned and not yet claimed, and how it has served
    /// the renewals it was given. One storage word per address, written by the same call that already wrote the earnings.
    /// `served` counts renewals this address made as an operator (the assigned one in the first day, or any operator after it)
    /// for a subscriber other than itself, **whose slice was not zero**; a relayed buy is not service. `missed` counts renewals
    /// that were assigned to this address, that someone else made after the first day, in a window the contract was not paused
    /// for. Both saturate at the top of a `uint32` and never revert. **This is advice for people and apps, and no rule of this
    /// contract reads it.** It is noisy on purpose: a renewal that was impossible in the first day (the subscriber topped up
    /// late) still counts a miss; items an operator rationally skips as too small count as misses; a change of the list inside
    /// a first day can blame the wrong operator; an attacker can grind subscriber addresses that hash to a chosen operator and
    /// let them go unrenewed in the first day; and `served` can be self-made by an operator that subscribes addresses of its
    /// own and renews them. A later change that ties stake or slashing to it must redo that analysis first.
    struct Tally {
        uint128 earned;
        uint32 served;
        uint32 missed;
        uint64 lastServedAt;
    }

    mapping(address who => Tally) private _tally;

    /// @notice The lock hash and the list hash of each item, written with the item. See `ItemLock`.
    mapping(bytes32 plan => mapping(uint32 number => ItemLock)) public lockOf;

    /// @notice A lock change waiting for its notice; `due` is zero when none waits.
    mapping(bytes32 plan => mapping(uint32 number => QueuedLock)) public queuedLock;

    /// @dev One lock for every state-changing function. Transient: it costs a few hundred gas and never outlives a call.
    bool private transient _locked;

    /// @notice A plan put an item up.
    event ItemPublished(bytes32 indexed plan, uint32 indexed number, uint64 price, uint8 flags, uint64 publishedAt);
    /// @notice An item's lock is set: on publish, and when a queued lock change is applied.
    event ItemLockSet(bytes32 indexed plan, uint32 indexed number, bytes32 lockHash, bytes32 listHash);
    /// @notice The runner queued a new lock file for an item; it can be applied from `effectiveAt`.
    event LockQueued(bytes32 indexed plan, uint32 indexed number, bytes32 lockHash, uint64 effectiveAt);
    /// @notice A queued lock change was cancelled by `by`.
    event LockCancelled(bytes32 indexed plan, uint32 indexed number, address by);
    /// @notice A plan changed an item's price or flags. What people already bought stays theirs.
    event ItemChanged(bytes32 indexed plan, uint32 indexed number, uint64 price, uint8 flags);
    /// @notice A plan switched "backers get the monthly periods free" on or off.
    event PeriodBackersSet(bytes32 indexed plan, bool on);
    /// @notice A plan changed what its three passes cost (zero: not offered). Passes already bought keep what they cover.
    event PassPricesSet(bytes32 indexed plan, uint64 soFar, uint64 soFarPlusYear, uint64 forever);
    /// @notice `payer` paid `price` and `to` got item `number` of `plan`. Both are indexed: a library is one filtered read.
    event ItemBought(bytes32 indexed plan, address indexed to, address indexed payer, uint32 number, uint256 price);
    /// @notice `payer` paid `price` and `to` got a pass of `scope` on `plan`, reaching from `boughtAt` (the block time of the buy).
    event PassBought(
        bytes32 indexed plan, address indexed to, address indexed payer, Scope scope, uint256 price, uint64 boughtAt
    );
    /// @notice A plan changed its monthly price. `price` is the one in force now, `pending` a rise that waits (zero when none)
    /// and `effectiveAt` the block time it applies from (zero when none).
    event SubscriptionPriceSet(bytes32 indexed plan, uint64 price, uint64 pending, uint64 effectiveAt);
    /// @notice `subscriber` paid `price` and is now paid up to `paidUntil`, renewing, up to `maxPrice` a month.
    event Subscribed(
        bytes32 indexed plan, address indexed subscriber, uint64 paidUntil, uint256 price, uint64 maxPrice
    );
    /// @notice `by` pulled one month's `price` from `subscriber`, who is now paid up to `paidUntil`.
    event Renewed(
        bytes32 indexed plan, address indexed subscriber, address indexed by, uint64 paidUntil, uint256 price
    );
    /// @notice `payer` paid `price` in all for `months` months for `to`, who is now paid up to `paidUntil`.
    event Gifted(
        bytes32 indexed plan, address indexed to, address indexed payer, uint8 months, uint64 paidUntil, uint256 price
    );
    /// @notice `subscriber` switched renewal off. Access stays to `paidUntil`; nothing is refunded.
    event Cancelled(bytes32 indexed plan, address indexed subscriber, uint64 paidUntil);
    /// @notice `subscriber` switched renewal back on, without paying, with this ceiling per month.
    event Resumed(bytes32 indexed plan, address indexed subscriber, uint64 maxPrice);
    /// @notice `subscriber` changed the most one renewal may pull.
    event MaxPriceSet(bytes32 indexed plan, address indexed subscriber, uint64 maxPrice);
    /// @notice `who` earned `amount` of the platform's part on a renewal of `payer`'s subscription to `plan`, as `role`
    /// (`ROLE_SLOT`, `ROLE_TAKEOVER`). Nothing moved: `claimEarned` pays it out.
    event Earned(address indexed who, bytes32 indexed plan, address indexed payer, uint256 amount, uint8 role);
    /// @notice `by` renewed `subscriber`'s subscription to `plan` after the first day of its window, a turn that belonged to
    /// `operator` (the operator the list picked for it). Only emitted for a renewal that went through; `operator`'s `missed`
    /// count rose by one. Evidence for people, never a rule (see `Tally`).
    event Missed(address indexed operator, bytes32 indexed plan, address indexed subscriber, address by);
    /// @notice The owner proposed new operator slices; they can be applied from `effectiveAt`.
    event CarveProposed(uint16 renewBps, uint16 relayBps, uint64 effectiveAt);
    /// @notice The operator slices changed.
    event CarveApplied(uint16 renewBps, uint16 relayBps);
    /// @notice The owner proposed a list of operators; it can be applied from `effectiveAt`.
    event OperatorsProposed(address indexed set, uint64 effectiveAt);
    /// @notice The list of operators changed (zero: none).
    event OperatorsApplied(address indexed set);
    /// @notice `amount` was sent to `who`, which an operator had earned.
    event FeesClaimed(address indexed who, uint256 amount);
    /// @notice The owner proposed a split; it can be applied from `effectiveAt`.
    event SplitProposed(uint16 platformBps, uint16 keyBps, uint16 storageBps, uint64 effectiveAt);
    /// @notice The owner's split now applies, to sales from this moment on.
    event SplitApplied(uint16 platformBps, uint16 keyBps, uint16 storageBps);
    /// @notice The owner proposed a sink for a bucket (zero: none); it can be applied from `effectiveAt`.
    event SinkProposed(Bucket indexed bucket, address indexed sink, uint64 effectiveAt);
    /// @notice The bucket is swept to this sink from now on.
    event SinkApplied(Bucket indexed bucket, address indexed sink);
    /// @notice The owner offered the key to `next` (zero: the offer was withdrawn).
    event OwnerProposed(address indexed owner, address indexed next);
    /// @notice The key changed hands.
    event OwnerChanged(address indexed previous, address indexed current);
    /// @notice A Pair signer queued a change that gives value away; it can be applied from `effectiveAt` unless a signer
    /// cancels it. `kind` is `QUEUED_*` and `target` the item for `QUEUED_ITEM`; the new values are in `queued`.
    event ChangeQueued(bytes32 indexed plan, uint8 kind, uint32 target, uint64 effectiveAt);
    /// @notice A signer of the plan's team cancelled the queued change (or the runner did).
    event ChangeCancelled(bytes32 indexed plan, address indexed by);
    /// @notice The owner stopped new sales and renewals.
    event SalesPaused();
    /// @notice The owner started new sales and renewals again.
    event SalesUnpaused();
    /// @notice A plan's accrued creator side was sent: into the project's pot (`intoPot`, `to` is its Treasury) or to the
    /// address the runner chose.
    event Claimed(bytes32 indexed plan, address indexed to, uint256 amount, bool intoPot);
    /// @notice A bucket was sent to its sink.
    event Swept(Bucket indexed bucket, address indexed sink, uint256 amount);
    /// @notice A plan's runner proposed where the creator side goes. It counts from `effectiveAt`, if the same runner in the
    /// same seat applies it.
    event PayoutProposed(bytes32 indexed plan, address to, address indexed by, uint64 effectiveAt);
    /// @notice A plan's payout address (zero: the pot) now counts, for as long as `setBy` stays runner in seat `setSeat`.
    event PayoutApplied(bytes32 indexed plan, address to, address indexed setBy, uint256 setSeat);

    /// @notice An address that must be set is zero, or is one that cannot receive money here.
    error BadAddress();
    /// @notice The `PlanAccess` reads another Launcher than this contract.
    error WrongLauncher();
    /// @notice The Launcher has no such plan.
    error UnknownPlan();
    /// @notice The plan's Treasury counts in another dollar than this contract.
    error WrongDollar();
    /// @notice Only the plan's runner may do this.
    error NotSeller();
    /// @notice The number the caller expected next is not the number the chain would give.
    error WrongNumber();
    /// @notice No such item.
    error UnknownItem();
    /// @notice One signer of a two-signer project cannot do this alone and at once: it gives value away. Queue it (it
    /// waits 14 days and either signer can cancel it), or, for a new post, publish it as not for sale first.
    error NeedsNotice();
    /// @notice A non-zero price is under `MIN_PRICE`.
    error PriceTooLow();
    /// @notice A price is over `MAX_PRICE`.
    error PriceTooHigh();
    /// @notice The flags carry a bit that means nothing.
    error BadFlags();
    /// @notice More than `MAX_BATCH` items in one call, or more items than a plan can number.
    error TooManyItems();
    /// @notice The item is free, or the person already has it for good. Nothing was taken.
    error AlreadyOwned();
    /// @notice The item has no price, or the creator marked it not for sale on its own.
    error NotForSale();
    /// @notice The plan does not offer this pass: its price is zero.
    error NotOffered();
    /// @notice New sales and renewals are paused. Try again later.
    error Paused();
    /// @notice Only the owner may do this.
    error NotOwner();
    /// @notice This person has never subscribed to this plan.
    error NoSubscription();
    /// @notice Renewal is already switched on.
    error AlreadyRenewing();
    /// @notice Renewal is switched off (cancelled, or never switched on after a gift).
    error NotRenewing();
    /// @notice The renewal window has not opened: it starts 3 days before the paid time runs out.
    error TooEarly();
    /// @notice The paid time has run out (and the renewal window with it): subscribe again.
    error TooLate();
    /// @notice A gift is for 1 to 12 months.
    error BadMonths();
    /// @notice The paid time would end more than 365 days from now.
    error TooFarAhead();
    /// @notice The price is above the most the buyer said they would pay.
    error PriceAboveMax();
    /// @notice The three parts taken from a sale add up to more than the buyer said they would accept.
    error CutAboveMax();
    /// @notice The payer holds fewer dollars than the price.
    error BalanceTooLow();
    /// @notice The payer let this contract take fewer dollars than the price.
    error AllowanceTooLow();
    /// @notice The dollar moved a different amount than it was asked to.
    error TokenMisbehaved();
    /// @notice A call came in while another was still running.
    error Reentrancy();
    /// @notice There is nothing owed to this plan, or nothing in this bucket.
    error NothingToClaim();
    /// @notice The bucket has no sink yet.
    error NoSink();
    /// @notice A part is over `MAX_PART_BPS`, or the three are over `MAX_CUT_BPS`.
    error BadSplit();
    /// @notice There is no payout change waiting for this runner in this seat; no split or sink change is waiting for the
    /// owner; or the caller is not the one the owner offered the key to.
    error NothingPending();
    /// @notice No change is queued on this plan (or the one that was queued belongs to a runner seat that has moved on).
    error NothingQueued();
    /// @notice The notice has not run out.
    error NotYet();
    /// @notice A post cannot be put up with a zero lock hash or a zero list hash.
    error NoLock();
    /// @notice What is owed is under what the project's pot takes at a time. It stays owed and adds up.
    error BelowPotMinimum();
    /// @notice The project's pot has no holders, so it cannot take money yet. It stays owed.
    error PotHasNoBackers();
    /// @notice The project's pot refused the money for another reason. It stays owed.
    error PotRefused();
    /// @notice The token refused to move the subscriber's dollars.
    error TransferFailed();
    /// @notice This renewal belongs to the operator whose turn it is, for now.
    error SlotReserved();
    /// @notice Only `orders` may call `buyFor`.
    error NotOrders();
    /// @notice `buyFor` was handed a kind of buy it does not know.
    error BadKind();

    modifier whenNotPaused() {
        _requireNotPaused();
        _;
    }

    modifier lock() {
        _enter();
        _;
        _locked = false;
    }

    /// @param launcher_ The Launcher whose projects are the plans; must be the one `planAccess_` reads.
    /// @param planAccess_ The backing rule to read.
    /// @param owner_ The platform's key.
    /// @param split_ The parts taken from every sale. A key or storage part must have its sink in `sinks_`: nothing may be
    /// held that nobody can claim. At launch both are zero.
    /// @param sinks_ Where the buckets are swept to; a key or storage sink must be a contract.
    constructor(
        ILauncherPlans launcher_,
        PlanAccess planAccess_,
        address owner_,
        Split memory split_,
        Sinks memory sinks_
    ) {
        if (address(launcher_) == address(0) || address(planAccess_) == address(0) || owner_ == address(0)) {
            revert BadAddress();
        }
        if (address(planAccess_.launcher()) != address(launcher_)) revert WrongLauncher();
        (address dollar,,,,) = ILauncherSales(address(launcher_)).platform();
        if (dollar == address(0)) revert BadAddress();
        launcher = launcher_;
        planAccess = planAccess_;
        quote = dollar;
        periodSeconds = planAccess_.periodSeconds();
        owner = owner_;
        _sinks = [sinks_.platform, sinks_.key, sinks_.storageKeepers];
        for (uint256 i; i < 3; ++i) {
            _checkSinkAddress(i != 0, _sinks[i]);
        }
        _checkSplit(split_.platformBps, split_.keyBps, split_.storageBps);
        _split = split_;
        // The signed-buy contract is made here and bound to this one for good (it makes no call back in its constructor: this
        // contract has no code yet). Done last, so every earlier check has passed.
        orders = address(new AccessOrders(address(this), dollar));
    }

    // ================================================= the rule ======================================================

    /// @notice Whether `user` may be given the key for `id` right now. False, never a revert, for a length other than 36,
    /// the zero address, a plan the Launcher does not know, a plan in another dollar, an item that is not published and a
    /// period that has not started.
    function hasAccess(address user, bytes calldata id) external view returns (bool) {
        return _why(user, id) != REASON_NONE;
    }

    /// @notice The reason `hasAccess` says yes (`REASON_*`), the first row that matches, or zero when it says no.
    function why(address user, bytes calldata id) external view returns (uint8) {
        return _why(user, id);
    }

    /// @notice The seal namespace of this contract: `keccak256(abi.encode(chainId, address(this)))`. A header sealed for
    /// this contract opens only through it.
    function sealNamespace() external view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this)));
    }

    /// @notice The content id of item `number` of `plan`: the plan key, then `0x80000000 + number`.
    function itemId(bytes32 plan, uint32 number) external pure returns (bytes memory) {
        if (number >= ITEM_BIT) revert WrongNumber();
        return abi.encodePacked(plan, ITEM_BIT | number);
    }

    /// @notice An item as it stands: zeros for a number that is not published.
    function itemOf(bytes32 plan, uint32 number) external view returns (uint64 publishedAt, uint64 price, uint8 flags) {
        Item memory it = _items[plan][number];
        return (it.publishedAt, it.price, it.flags);
    }

    /// @notice Whether people who back `plan` open its monthly periods free. A plan nobody wrote anything for says yes.
    function periodBackersFree(bytes32 plan) external view returns (bool) {
        return !_periodBackersOff[plan];
    }

    /// @notice Whether `user` bought item `number` of `plan`, or was given it. For good: nothing here takes it away.
    function owns(bytes32 plan, address user, uint32 number) external view returns (bool) {
        return _owns(plan, user, number);
    }

    /// @notice What `user` holds on `plan`: the block time each pass was bought, zero for one never bought. A pass reaches
    /// from the post's publish time (an item) or the period's start (a period) up to that time, plus 365 days for the
    /// second, and for ever for the third.
    function passOf(bytes32 plan, address user)
        external
        view
        returns (uint64 soFarAt, uint64 yearAt, uint64 foreverAt)
    {
        Pass memory a = _passes[plan][user];
        return (a.soFarAt, a.yearAt, a.foreverAt);
    }

    /// @notice What `plan` asks for its three passes now; zero means that pass is not offered.
    function passPricesOf(bytes32 plan) external view returns (uint64 soFar, uint64 soFarPlusYear, uint64 forever) {
        PassPrices memory pp = _passPrices[plan];
        return (pp.soFar, pp.soFarPlusYear, pp.forever);
    }

    /// @notice `user`'s subscription to `plan`: access lasts while `paidUntil` is in the future (zero: never subscribed or
    /// gifted), `maxPrice` is the most one renewal may pull, and `renewing` whether `renew` may pull at all.
    function subscriptionOf(bytes32 plan, address user)
        external
        view
        returns (uint64 paidUntil, uint64 maxPrice, bool renewing)
    {
        Subscription memory s = _subs[plan][user];
        return (s.paidUntil, s.maxPrice, s.renewing);
    }

    /// @notice What `plan`'s subscription costs a month this second: the price in force (zero: not offered), and the rise
    /// that still waits with the time it starts (both zero when none waits). A rise that is due is already the price.
    function effectivePrice(bytes32 plan) external view returns (uint64 price, uint64 pending, uint64 pendingAt) {
        SubscriptionTerms memory t = _settled(_subTerms[plan]);
        return (t.price, t.pending, t.pendingAt);
    }

    /// @notice Whether `renew(plan, subscriber)` would go through now **if the caller of this view made it**, and if not why
    /// not: `ok` and a `RENEW_*` code. The same code runs in `renew` itself, so this cannot disagree with it. In the
    /// operator's first day (`operatorFor`) only that operator and the subscriber get `RENEW_OK`; ask with the operator's
    /// address as the `from` of the call. It cannot predict `RENEW_TOKEN_REFUSED`: only the token knows.
    function renewable(bytes32 plan, address subscriber) external view returns (bool ok, uint8 reason) {
        Subscription memory s = _subs[plan][subscriber];
        (reason,) = _renewState(plan, subscriber, s);
        if (reason == RENEW_OK) (reason,,) = _decide(plan, subscriber, s, Memo(false, false));
        return (reason == RENEW_OK, reason);
    }

    /// @notice How many times `renew` or `renewMany` has renewed `subscriber`'s subscription to `plan`: the number of turns
    /// of the round robin that have gone by. The operator for the next one is picked from it.
    function renewalsOf(bytes32 plan, address subscriber) external view returns (uint32) {
        return _subs[plan][subscriber].renewals;
    }

    /// @notice Who holds the exclusive right to renew `subscriber`'s subscription, and until when. `slotEndsAt` is two days
    /// before `paidUntil` (zero with no subscription): the first day of the three-day window is the assigned operator's, then
    /// anyone may renew, and an operator who does so earns. `operator` is non-zero only while `now < slotEndsAt`, a set
    /// exists, the operators' slice is not zero and the set answered; **once the slot has passed it is zero**, so a keeper
    /// that trusts it never waits for someone with no exclusive right. Before the slot opens it is the answer under today's
    /// set and slice (a change that waits can still move it).
    function operatorFor(bytes32 plan, address subscriber) external view returns (address operator, uint64 slotEndsAt) {
        Subscription memory s = _subs[plan][subscriber];
        if (s.paidUntil == 0) return (address(0), 0);
        slotEndsAt = s.paidUntil - TAKEOVER_BEFORE;
        if (block.timestamp < slotEndsAt) operator = _assigned(plan, subscriber, s.renewals);
    }

    /// @notice What `who` has earned as a renewal operator and has not claimed.
    function earnedOf(address who) external view returns (uint256) {
        return _tally[who].earned;
    }

    /// @notice How `who` has served the renewals it was given, in one read: what it has earned and not claimed, the renewals it
    /// made as an operator for subscribers other than itself (`served`), the turns assigned to it that someone else made after
    /// the first day (`missed`), and the block time of its last service (zero if never). Counts live for good: a claim zeroes
    /// `earned` only. **Advice for people and apps, noisy by design, and no rule of this contract reads it** (see `Tally`).
    function tallyOf(address who)
        external
        view
        returns (uint128 earned, uint32 served, uint32 missed, uint64 lastServedAt)
    {
        Tally memory t = _tally[who];
        return (t.earned, t.served, t.missed, t.lastServedAt);
    }

    /// @notice The operator slices in force (`renewBps` of a renewal, `relayBps` of a signed buy) and the pair that waits,
    /// with when the owner may apply it (`due` is zero, and the pair too, when none waits).
    function carveOf()
        external
        view
        returns (uint16 renewBps, uint16 relayBps, uint16 nextRenewBps, uint16 nextRelayBps, uint64 due)
    {
        Carve memory c = _carve;
        return (c.renewBps, c.relayBps, c.nextRenewBps, c.nextRelayBps, c.due);
    }

    // ================================================= the split =====================================================

    /// @notice How a price divides under the split in force: the creator's side, then Creaton, the key keepers and the
    /// storage keepers. Each of the last three is `price * bps / 10,000` rounded down; the creator gets what is left, so
    /// the four add up to the price exactly and the creator gets the dust (at most 3 smallest units).
    function splitOf(uint256 price)
        external
        view
        returns (uint256 creator, uint256 platform, uint256 key, uint256 storageKeepers)
    {
        return _divide(price, _split);
    }

    /// @notice The split in force, the one waiting and when the owner may apply it (`pendingAt` is zero, and `pending`
    /// too, when none waits).
    function currentSplit() external view returns (Split memory split, Split memory pending, uint64 pendingAt) {
        SplitChange memory c = _pendingSplit;
        return (_split, Split(c.platformBps, c.keyBps, c.storageBps), c.due);
    }

    /// @notice Where each bucket is swept to; zero means none yet.
    function sinkOf(Bucket bucket) external view returns (address) {
        return _sinks[uint8(bucket)];
    }

    /// @notice What a bucket holds right now.
    function poolOf(Bucket bucket) external view returns (uint256) {
        return _poolOf(_pools, bucket);
    }

    /// @notice What `plan`'s creator side has earned and nobody has claimed yet.
    function owedOf(bytes32 plan) external view returns (uint256) {
        return _owed[plan];
    }

    /// @notice Where `claim` would send `plan`'s money now. `to` is the address the runner applied (zero: the pot), `setBy`
    /// the runner who applied it, and `counts` whether it still counts: the same person is still runner, in the same seat.
    /// When it does not count, `claim` pays into the pot.
    function payoutOf(bytes32 plan) external view returns (address to, address setBy, bool counts) {
        Payout storage po = _payout[plan];
        address treasury = _plan(plan).treasury;
        return (po.to, po.setBy, treasury != address(0) && _counts(po, treasury));
    }

    /// @notice A payout change that waits: the address (zero: the pot), the runner who proposed it, the seat it was proposed
    /// in and when it may be applied. All zero when none waits.
    function pendingPayoutOf(bytes32 plan)
        external
        view
        returns (address to, address by, uint256 seat, uint64 effectiveAt)
    {
        Payout storage po = _payout[plan];
        return (po.pendingTo, po.pendingBy, po.pendingSeat, po.pendingAt);
    }

    // ================================================= the seller ====================================================

    /// @notice Put the next post of `plan` up for sale. The plan's runner, or one signer of its Pair (who may publish only a
    /// post that is not for sale on its own and not free: `NeedsNotice` otherwise). The creator seals first, with the number
    /// they expect, uploads the header, then publishes with that number: if another post got in first the call reverts and
    /// they seal again.
    /// @param plan The plan's Launcher key.
    /// @param expectedNumber The number the creator sealed for; must equal `itemCount(plan)`.
    /// @param price Zero (not sold on its own), or between `MIN_PRICE` and `MAX_PRICE`.
    /// @param flags `FLAG_FREE | FLAG_BACKERS_FREE | FLAG_NOT_FOR_SALE`.
    /// @param lockHash The sha256 of the lock file; never zero (`NoLock`). Written with the item, so no item exists without one.
    /// @param listHash The sha256 of the list file the lock opens; never zero, and it never changes afterwards.
    /// @return number The item's number.
    function publishItem(
        bytes32 plan,
        uint32 expectedNumber,
        uint64 price,
        uint8 flags,
        bytes32 lockHash,
        bytes32 listHash
    ) external lock whenNotPaused returns (uint32 number) {
        (, bool signer) = _requireSeller(plan);
        if (itemCount[plan] != expectedNumber) revert WrongNumber();
        _checkItem(price, flags);
        if (signer) _requireClosed(price, flags);
        number = expectedNumber;
        if (number >= ITEM_BIT) revert TooManyItems();
        if (lockHash == bytes32(0) || listHash == bytes32(0)) revert NoLock();
        _publish(plan, number, price, flags, lockHash, listHash);
        itemCount[plan] = number + 1;
    }

    /// @notice Put up several posts at once: they get consecutive numbers from `expectedFirst`. The plan's runner, or one
    /// signer of its Pair with the limit of `publishItem`.
    /// @param plan The plan's Launcher key.
    /// @param expectedFirst The number the creator sealed the first one for; must equal `itemCount(plan)`.
    /// @param ins The posts, at most `MAX_BATCH`; an empty list does nothing.
    /// @return first The number of the first post.
    function publishItems(bytes32 plan, uint32 expectedFirst, ItemIn[] calldata ins)
        external
        lock
        whenNotPaused
        returns (uint32 first)
    {
        (, bool signer) = _requireSeller(plan);
        if (ins.length > MAX_BATCH) revert TooManyItems();
        if (itemCount[plan] != expectedFirst) revert WrongNumber();
        if (uint256(expectedFirst) + ins.length > ITEM_BIT) revert TooManyItems();
        first = expectedFirst;
        for (uint256 i; i < ins.length; ++i) {
            _checkItem(ins[i].price, ins[i].flags);
            if (signer) _requireClosed(ins[i].price, ins[i].flags);
            if (ins[i].lockHash == bytes32(0) || ins[i].listHash == bytes32(0)) revert NoLock();
            // forge-lint: disable-next-line(unsafe-typecast)
            _publish(plan, first + uint32(i), ins[i].price, ins[i].flags, ins[i].lockHash, ins[i].listHash); // `i < MAX_BATCH`
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        if (ins.length != 0) itemCount[plan] = first + uint32(ins.length); // `ins.length <= MAX_BATCH`
    }

    /// @notice Change an item's price and flags. The plan's runner: it takes effect at once. One signer of its Pair: at once
    /// when the post becomes no more open than it was (a higher price, not for sale; "backers get this free" either way),
    /// and queued for 14 days when it gives more away (a lower price, free, opening a post for sale). It never takes away
    /// what a person already has.
    /// @param plan The plan's Launcher key.
    /// @param number The item's number; must be published.
    /// @param price Zero, or between `MIN_PRICE` and `MAX_PRICE`.
    /// @param flags `FLAG_FREE | FLAG_BACKERS_FREE | FLAG_NOT_FOR_SALE`.
    function setItem(bytes32 plan, uint32 number, uint64 price, uint8 flags) external lock {
        (address treasury, bool signer) = _requireSeller(plan);
        if (number >= itemCount[plan]) revert UnknownItem();
        _checkItem(price, flags);
        Item storage it = _items[plan][number];
        if (signer && _rank(price, flags) < _rank(it.price, it.flags)) {
            _queue(plan, treasury, QUEUED_ITEM, number, price, flags, 0);
            return;
        }
        _changeItem(plan, number, price, flags);
    }

    /// @notice Switch "people who back this plan open its monthly periods free" on or off. The plan's runner, or either
    /// signer of its Pair (it can be switched back at any time, so nothing is given away for good). A plan nobody wrote
    /// anything for has it on (today's behaviour).
    /// @param plan The plan's Launcher key.
    /// @param on True: backers open periods free as `PlanAccess` says. False: backing gives nothing for periods here.
    function setPeriodBackersFree(bytes32 plan, bool on) external lock {
        _requireSeller(plan);
        _periodBackersOff[plan] = !on;
        emit PeriodBackersSet(plan, on);
    }

    /// @notice Set what the three passes cost. The plan's runner: at once; a buyer is protected by the `maxPrice` they sign,
    /// and passes already bought never change. Zero switches that pass off for new buyers. One signer of its Pair: a price
    /// that goes up, or to zero, is written at once, and a price that goes down, or from zero (a new offer) is queued
    /// together for 14 days, with `KEEP` for the others.
    /// @param plan The plan's Launcher key.
    /// @param soFar Price of "everything so far".
    /// @param soFarPlusYear Price of "everything so far plus the next 12 months".
    /// @param forever Price of "everything forever".
    function setPassPrices(bytes32 plan, uint64 soFar, uint64 soFarPlusYear, uint64 forever) external lock {
        (address treasury, bool signer) = _requireSeller(plan);
        _checkPrice(soFar);
        _checkPrice(soFarPlusYear);
        _checkPrice(forever);
        if (signer) {
            PassPrices memory old = _passPrices[plan];
            (uint64 a, uint64 b, uint64 c) = (soFar, soFarPlusYear, forever);
            (soFar, a) = _gate(old.soFar, soFar);
            (soFarPlusYear, b) = _gate(old.soFarPlusYear, soFarPlusYear);
            (forever, c) = _gate(old.forever, forever);
            if (a != KEEP || b != KEEP || c != KEEP) _queue(plan, treasury, QUEUED_PASSES, 0, a, b, c);
        }
        _passPrices[plan] = PassPrices(soFar, soFarPlusYear, forever);
        emit PassPricesSet(plan, soFar, soFarPlusYear, forever);
    }

    /// @notice Set the monthly price of `plan`'s subscription; zero switches it off for new sign-ups and for renewals. Only
    /// the plan's runner (one signer of its Pair: a fall, or a first price, is queued for 14 days instead, and a rise or zero
    /// is as below). A price **at or below** the one in force applies at once and cancels any rise that waits. A price
    /// **above** it waits `PRICE_NOTICE` (14 days) and replaces any rise already waiting, restarting the notice: a rise to 10
    /// proposed on day 0 and a rise to 100 on day 13 gives 100 on day 27 and 10 never applies. A rise that is due (its time
    /// has come, inclusive) is the price in force from that second, for new sign-ups and renewals alike. The first price of
    /// a plan that offers no subscription (price zero) applies at once: nobody pays it yet.
    /// @param plan The plan's Launcher key.
    /// @param monthlyPrice Zero, or between `MIN_PRICE` and `MAX_PRICE`, for 30 days.
    function setSubscription(bytes32 plan, uint64 monthlyPrice) external lock {
        (address treasury, bool signer) = _requireSeller(plan);
        _checkPrice(monthlyPrice);
        if (signer && _rank(monthlyPrice) < _rank(_priceNow(plan))) {
            _queue(plan, treasury, QUEUED_SUBSCRIPTION, 0, monthlyPrice, 0, 0);
            return;
        }
        _changeSubscription(plan, monthlyPrice);
    }

    /// @notice Say where `plan`'s creator side should go: an address, or zero for the project's pot. Only the plan's runner
    /// (a Pair-run project has no way to call this, so it keeps the pot). It counts after `PAYOUT_NOTICE`, and only if the
    /// same runner, in the same seat, applies it. A newer proposal replaces an older one.
    /// @param plan The plan's Launcher key.
    /// @param to The address, or zero for the pot. Not this contract and not the dollar.
    function proposePayout(bytes32 plan, address to) external lock {
        address treasury = _requireRunner(plan);
        if (to == address(this) || to == quote) revert BadAddress();
        Payout storage po = _payout[plan];
        uint64 effectiveAt = uint64(block.timestamp) + PAYOUT_NOTICE;
        (po.pendingTo, po.pendingBy, po.pendingSeat, po.pendingAt) =
        (to, msg.sender, ITreasurySales(treasury).agentEpoch(), effectiveAt);
        emit PayoutProposed(plan, to, msg.sender, effectiveAt);
    }

    /// @notice Make the proposed payout count. Only the runner who proposed it, still in the seat it was proposed in: after
    /// a hand-over the proposal is dead and the new runner proposes their own.
    /// @param plan The plan's Launcher key.
    function applyPayout(bytes32 plan) external lock {
        address treasury = _requireRunner(plan);
        Payout storage po = _payout[plan];
        uint256 seat = ITreasurySales(treasury).agentEpoch();
        if (po.pendingAt == 0 || po.pendingBy != msg.sender || po.pendingSeat != seat) revert NothingPending();
        if (block.timestamp < po.pendingAt) revert NotYet();
        (po.to, po.setBy, po.setSeat) = (po.pendingTo, msg.sender, seat);
        (po.pendingTo, po.pendingBy, po.pendingSeat, po.pendingAt) = (address(0), address(0), 0, 0);
        emit PayoutApplied(plan, po.to, msg.sender, seat);
    }

    // ================================================= the queue =====================================================

    /// @notice Cancel the change a Pair signer queued on `plan` (whoever queued it). The plan's runner, or either signer of
    /// its Pair: so a signer who sees the other one queue a price cut has the notice to stop it. Reverts when nothing is
    /// queued.
    /// @param plan The plan's Launcher key.
    function cancelPending(bytes32 plan) external {
        _requireSeller(plan);
        if (queued[plan].due == 0) revert NothingQueued();
        delete queued[plan];
        emit ChangeCancelled(plan, msg.sender);
    }

    /// @notice Apply the change a Pair signer queued on `plan`, once its 14 days have run out and nobody cancelled it.
    /// Anyone may call it (it does only what was queued, in public, and what the other signer let stand). It counts only in
    /// the runner seat it was queued in: after the seat moved on it is dead and `NothingQueued`. A pause does not stop it.
    /// @param plan The plan's Launcher key.
    function applyQueued(bytes32 plan) external {
        Queued memory q = queued[plan];
        if (q.due == 0) revert NothingQueued();
        if (q.seat != ITreasurySales(_requireKnown(plan).treasury).agentEpoch()) revert NothingQueued();
        if (block.timestamp < q.due) revert NotYet();
        delete queued[plan];
        if (q.kind == QUEUED_ITEM) {
            // forge-lint: disable-next-line(unsafe-typecast)
            _changeItem(plan, q.target, q.a, uint8(q.b)); // checked when it was queued
        } else if (q.kind == QUEUED_PASSES) {
            PassPrices memory pp = _passPrices[plan];
            if (q.a != KEEP) pp.soFar = q.a;
            if (q.b != KEEP) pp.soFarPlusYear = q.b;
            if (q.c != KEEP) pp.forever = q.c;
            _passPrices[plan] = pp;
            emit PassPricesSet(plan, pp.soFar, pp.soFarPlusYear, pp.forever);
        } else {
            _changeSubscription(plan, q.a);
        }
    }

    /// @notice Queue a new lock file for a published item. Only the plan's runner (a Pair signer cannot): it waits
    /// `PRICE_NOTICE` (14 days) in public, and a second call replaces the first and restarts the notice. The list hash
    /// never changes, so the new lock must open the same list, which means it must keep the same item key. A notice is a
    /// warning, not a protection: a runner who queues a lock that does not open the list breaks the item for everyone.
    /// Works while paused, like `setItem`.
    /// @param plan The plan's Launcher key.
    /// @param number The item's number; must be published.
    /// @param lockHash The sha256 of the new lock file; never zero.
    function queueLock(bytes32 plan, uint32 number, bytes32 lockHash) external lock {
        (address treasury, bool signer) = _requireSeller(plan);
        if (signer) revert NotSeller();
        if (number >= itemCount[plan]) revert UnknownItem();
        if (lockHash == bytes32(0)) revert NoLock();
        uint64 due = uint64(block.timestamp) + PRICE_NOTICE;
        queuedLock[plan][number] = QueuedLock(lockHash, due, uint64(ITreasurySales(treasury).agentEpoch()));
        emit LockQueued(plan, number, lockHash, due);
    }

    /// @notice Make the queued lock the item's lock, once its notice has run out and nobody cancelled it. Anyone may call it
    /// (it does only what was queued, in public). A queue from a runner seat that has moved on is dead. The list hash is not
    /// touched. A pause does not stop it.
    /// @param plan The plan's Launcher key.
    /// @param number The item's number.
    function applyLock(bytes32 plan, uint32 number) external {
        QueuedLock memory q = queuedLock[plan][number];
        if (q.due == 0) revert NothingQueued();
        if (q.seat != ITreasurySales(_requireKnown(plan).treasury).agentEpoch()) revert NothingQueued();
        if (block.timestamp < q.due) revert NotYet();
        delete queuedLock[plan][number];
        lockOf[plan][number].lockHash = q.lockHash;
        emit ItemLockSet(plan, number, q.lockHash, lockOf[plan][number].listHash);
    }

    /// @notice Cancel a queued lock change. The plan's runner or either signer of its Pair.
    /// @param plan The plan's Launcher key.
    /// @param number The item's number.
    function cancelLock(bytes32 plan, uint32 number) external lock {
        _requireSeller(plan);
        if (queuedLock[plan][number].due == 0) revert NothingQueued();
        delete queuedLock[plan][number];
        emit LockCancelled(plan, number, msg.sender);
    }

    // ================================================= the owner =====================================================

    /// @notice Propose a new split: Creaton's, the key keepers' and the storage keepers' parts of every sale, in basis points
    /// of the price (the creator's side is what is left). It can be applied after `SPLIT_NOTICE` (14 days) and changes no sale
    /// made before. A part over `MAX_PART_BPS`, or all three over `MAX_CUT_BPS`, is refused (`BadSplit`), and so is a key or
    /// storage part with no sink set (`NoSink`): nothing may be held that nobody can claim. A newer proposal replaces an
    /// older one and restarts the notice. Only the owner.
    /// @param next The proposed parts.
    function proposeSplit(Split calldata next) external {
        _requireOwner();
        _checkSplit(next.platformBps, next.keyBps, next.storageBps);
        uint64 due = uint64(block.timestamp) + SPLIT_NOTICE;
        _pendingSplit = SplitChange(next.platformBps, next.keyBps, next.storageBps, due);
        emit SplitProposed(next.platformBps, next.keyBps, next.storageBps, due);
    }

    /// @notice Make the proposed split the one in force, from this block on. The caps and the sink rule are checked again
    /// with the sinks as they are now. Only the owner, and only once the notice has run out.
    function applySplit() external {
        _requireOwner();
        SplitChange memory c = _pendingSplit;
        if (c.due == 0) revert NothingPending();
        if (block.timestamp < c.due) revert NotYet();
        _checkSplit(c.platformBps, c.keyBps, c.storageBps);
        _split = Split(c.platformBps, c.keyBps, c.storageBps);
        delete _pendingSplit;
        emit SplitApplied(c.platformBps, c.keyBps, c.storageBps);
    }

    /// @notice Propose where a bucket is swept to (zero: none). A key or storage sink must be a contract and cannot be zero
    /// while that part of the split is not; no sink may be this contract or the dollar. It can be applied after
    /// `SPLIT_NOTICE` (14 days). Money already in the bucket goes to whichever sink is set when `sweep` is called, so anyone
    /// may sweep to the old sink in the notice. A newer proposal for the bucket replaces an older one. Only the owner.
    /// @param bucket Which bucket.
    /// @param sink The proposed sink.
    function proposeSink(Bucket bucket, address sink) external {
        _requireOwner();
        _checkSink(bucket, sink);
        uint64 due = uint64(block.timestamp) + SPLIT_NOTICE;
        pendingSinks[uint8(bucket)] = SinkChange(sink, due);
        emit SinkProposed(bucket, sink, due);
    }

    /// @notice Make the proposed sink of `bucket` the one swept to, from this block on, after the notice. The address is
    /// checked again. Only the owner.
    /// @param bucket Which bucket.
    function applySink(Bucket bucket) external {
        _requireOwner();
        SinkChange memory c = pendingSinks[uint8(bucket)];
        if (c.due == 0) revert NothingPending();
        if (block.timestamp < c.due) revert NotYet();
        _checkSink(bucket, c.sink);
        _sinks[uint8(bucket)] = c.sink;
        delete pendingSinks[uint8(bucket)];
        emit SinkApplied(bucket, c.sink);
    }

    /// @notice Propose the operators' slices: how much of every renewal an operator earns and how much of a signed buy a
    /// relayer earns, in basis points of the price. Both come out of the platform's own part and are never added to anything,
    /// so neither can be above `platformBps`, the creator's side never moves, and no buyer's `maxCutBps` is touched
    /// (`BadSplit` otherwise). It can be applied after `SPLIT_NOTICE` (14 days). A newer proposal replaces an older one and
    /// restarts the notice. Only the owner.
    /// @param renewBps The renewal operator's slice.
    /// @param relayBps The relayer's slice.
    function proposeCarve(uint16 renewBps, uint16 relayBps) external {
        _requireOwner();
        _checkCarve(renewBps, relayBps);
        uint64 due = uint64(block.timestamp) + SPLIT_NOTICE;
        Carve memory c = _carve;
        (c.nextRenewBps, c.nextRelayBps, c.due) = (renewBps, relayBps, due);
        _carve = c;
        emit CarveProposed(renewBps, relayBps, due);
    }

    /// @notice Make the proposed slices the ones in force, from this block on. They are checked again against the platform's
    /// part as it is now. Only the owner, and only once the notice has run out.
    function applyCarve() external {
        _requireOwner();
        Carve memory c = _carve;
        if (c.due == 0) revert NothingPending();
        if (block.timestamp < c.due) revert NotYet();
        _checkCarve(c.nextRenewBps, c.nextRelayBps);
        _carve = Carve(c.nextRenewBps, c.nextRelayBps, 0, 0, 0);
        emit CarveApplied(c.nextRenewBps, c.nextRelayBps);
    }

    /// @notice Propose the list of renewal operators (`IOperatorSet`; zero: none). It must be a contract that is not this one
    /// or the dollar. It can be applied after `SPLIT_NOTICE` (14 days). A newer proposal replaces an older one. The set
    /// cannot stop a renewal whatever it answers (see `renew`). Only the owner.
    /// @param set The proposed list.
    function proposeOperators(address set) external {
        _requireOwner();
        _checkOperators(set);
        uint64 due = uint64(block.timestamp) + SPLIT_NOTICE;
        pendingOperators = SinkChange(set, due);
        emit OperatorsProposed(set, due);
    }

    /// @notice Make the proposed list the one asked, from this block on, after the notice. The address is checked again.
    /// Only the owner.
    function applyOperators() external {
        _requireOwner();
        SinkChange memory c = pendingOperators;
        if (c.due == 0) revert NothingPending();
        if (block.timestamp < c.due) revert NotYet();
        _checkOperators(c.sink);
        operators = c.sink;
        delete pendingOperators;
        emit OperatorsApplied(c.sink);
    }

    /// @notice Offer the owner's key to `next`; it changes hands only when `next` calls `acceptOwner`. Zero withdraws an
    /// offer. A newer offer replaces an older one. Only the owner.
    /// @param next The one the key is offered to.
    function transferOwner(address next) external {
        _requireOwner();
        pendingOwner = next;
        emit OwnerProposed(msg.sender, next);
    }

    /// @notice Take the owner's key, if it was offered to you.
    function acceptOwner() external {
        if (msg.sender != pendingOwner || msg.sender == address(0)) revert NothingPending();
        emit OwnerChanged(owner, msg.sender);
        (owner, pendingOwner) = (msg.sender, address(0));
    }

    /// @notice Stop new sales: publishing, buying, subscribing, renewing and gifting. Nothing else stops: `hasAccess` keeps
    /// answering, so what people paid for keeps opening; `claim`, `sweep`, `cancel`, `resume`, `setMaxPrice`, every price
    /// change and the queue keep working. A pause never ends a subscription by itself (see `unpausedAt`). Only the owner.
    /// Pausing a paused contract does nothing.
    function pause() external {
        _requireOwner();
        if (paused) return;
        paused = true;
        emit SalesPaused();
    }

    /// @notice Start new sales again, and note the time: a renewal window that closed during the pause stays open for
    /// `RENEW_LATE` after it. Only the owner. Unpausing a contract that is not paused does nothing.
    function unpause() external {
        _requireOwner();
        if (!paused) return;
        paused = false;
        unpausedAt = uint64(block.timestamp);
        emit SalesUnpaused();
    }

    // ================================================= the buyer =====================================================

    /// @notice Buy item `number` of `plan` for `to` (yourself, or a gift: you pay, `to` gets it, and nothing here moves it
    /// again). The price is taken from the caller; nothing is paid out to anyone, the parts are only written down.
    /// Reverts, taking nothing, when `to` already has the item for good (it is free, or they bought it), when it is not for
    /// sale, when the price is above `maxPrice` or the split takes more than `maxCutBps` (so a price or split that moved
    /// after the buyer looked cannot cost more than they agreed to), or when the caller's dollars or allowance are short.
    /// A pass that covers the item counts as owning it. Having a subscription or backing the plan does not: neither is for
    /// good.
    /// @param plan The plan's Launcher key.
    /// @param number The item's number.
    /// @param to Who gets the item; not the zero address.
    /// @param maxPrice The most the caller will pay, in the smallest unit.
    /// @param maxCutBps The most the platform, key and storage parts may add up to, in basis points of the price.
    function buyItem(bytes32 plan, uint32 number, address to, uint256 maxPrice, uint16 maxCutBps)
        external
        lock
        whenNotPaused
    {
        _buyItem(msg.sender, address(0), plan, number, to, maxPrice, maxCutBps);
    }

    /// @notice Buy a pass on `plan` for `to` (yourself, or a gift: you pay, `to` gets it, and nothing here moves it again).
    /// Like `buyItem`, nothing is paid out to anyone, the parts are only written down. Reverts, taking nothing, when `to`
    /// already holds "forever", when the pass would add nothing (below), when the plan does not offer it, when the price is
    /// above `maxPrice` or the split takes more than `maxCutBps`, or when the caller's dollars or allowance are short.
    ///
    /// A pass reaches by time: "so far" every post published by this block's time (the same second included), "so far plus
    /// the next 12 months" the same and every post published up to 365 days later (the last second included), "forever" every
    /// post. Buying a scope again, to reach newer posts, is allowed only when it adds something: "so far" when the newest post
    /// was published after everything `to`'s passes reach, "so far plus 12 months" when it was published after the old
    /// window's end, and "forever" never. A first "so far plus 12 months" or "forever" is always allowed, since it reaches
    /// posts not yet made. A first "so far" needs at least one published post.
    /// @param plan The plan's Launcher key.
    /// @param scope What the pass reaches.
    /// @param to Who gets the pass; not the zero address.
    /// @param maxPrice The most the caller will pay, in the smallest unit.
    /// @param maxCutBps The most the platform, key and storage parts may add up to, in basis points of the price.
    function buyPass(bytes32 plan, Scope scope, address to, uint256 maxPrice, uint16 maxCutBps)
        external
        lock
        whenNotPaused
    {
        _buyPass(msg.sender, address(0), plan, scope, to, maxPrice, maxCutBps);
    }

    /// @notice Subscribe to `plan` for 30 days at the price in force, or pay for 30 more days, and switch renewal on. Allowed
    /// at any time: first sign-up, after a cancel, after a lapse, after a gift, or inside the renewal window. It never
    /// shortens access: the new end is 30 days after the later of the current end and now, so prepaid days are never lost.
    /// Reverts, taking nothing, when the plan offers no subscription, when the price is above `maxPrice` or the split takes
    /// more than `maxCutBps`, when the new end would be more than `MAX_PREPAID` from now, or when the caller's dollars or
    /// allowance are short. Later renewals pull at most `maxPrice` (so approve `maxPrice` times 12 to cover the next year).
    /// @param plan The plan's Launcher key.
    /// @param maxPrice The most one month may cost, now and at every renewal, in the smallest unit.
    /// @param maxCutBps The most the platform, key and storage parts may add up to, in basis points of the price.
    function subscribe(bytes32 plan, uint256 maxPrice, uint16 maxCutBps) external lock whenNotPaused {
        _subscribe(msg.sender, address(0), plan, maxPrice, maxCutBps);
    }

    /// @notice Pay for `months` months of `plan` for `to` (yourself, or a gift: you pay, `to` is paid up, and nothing here
    /// moves it again). The months are added to the later of `to`'s current end and now, and all are paid at the price in
    /// force this second; months already paid are never repriced. It never changes whether `to` renews and never moves
    /// their end back. Reverts, taking nothing, for 0 or more than 12 months, when the plan offers no subscription, when the
    /// price of one month is above `maxPricePerMonth` (so a ceiling of 8.00 protects a six-month gift priced 48.00), when the
    /// split takes more than `maxCutBps`, when the new end would be more than `MAX_PREPAID` from now, or when the caller's
    /// dollars or allowance are short.
    /// @param plan The plan's Launcher key.
    /// @param to Who is paid up; not the zero address.
    /// @param months 1 to 12.
    /// @param maxPricePerMonth The most one month may cost, in the smallest unit.
    /// @param maxCutBps The most the platform, key and storage parts may add up to, in basis points of the price.
    function giftMonths(bytes32 plan, address to, uint8 months, uint256 maxPricePerMonth, uint16 maxCutBps)
        external
        lock
        whenNotPaused
    {
        _giftMonths(msg.sender, address(0), plan, to, months, maxPricePerMonth, maxCutBps);
    }

    /// @notice A buyer's signed buy, made for them: `buyItem`, `buyPass`, `subscribe` or `giftMonths` (`p.kind`) **as `payer`**,
    /// whose dollars are taken (they must have given this contract an allowance) and whose ceilings (`p.maxPrice`,
    /// `p.maxCutBps`) apply. Only `orders` may call it, after it has checked the buyer's signature, deadline and nonce
    /// (`AccessOrders.fill`); nobody else can spend anyone's allowance through it (`NotOrders`). Events name the payer, never
    /// the relayer. When `relayer` is not zero and the relayer's slice (`carveOf`) is not zero, the relayer earns that slice
    /// of the price out of the platform's own part (role `ROLE_RELAYED`), never from the creator's. Paused: reverts.
    /// @param payer The buyer, whose dollars these are.
    /// @param relayer Who submitted the order; zero for none.
    /// @param p The buy.
    function buyFor(address payer, address relayer, Purchase calldata p) external lock whenNotPaused {
        if (msg.sender != orders) revert NotOrders();
        uint8 kind = p.kind;
        if (kind == KIND_ITEM) {
            _buyItem(payer, relayer, p.plan, p.number, p.to, p.maxPrice, p.maxCutBps);
        } else if (kind == KIND_PASS) {
            _buyPass(payer, relayer, p.plan, Scope(p.scope), p.to, p.maxPrice, p.maxCutBps);
        } else if (kind == KIND_SUBSCRIBE) {
            _subscribe(payer, relayer, p.plan, p.maxPrice, p.maxCutBps);
        } else if (kind == KIND_GIFT) {
            _giftMonths(payer, relayer, p.plan, p.to, p.months, p.maxPrice, p.maxCutBps);
        } else {
            revert BadKind();
        }
    }

    /// @notice Switch your own renewal back on **without paying**, while you are still paid up: "keep my subscription" for
    /// someone who cancelled by mistake, or whose months were gifted and who now wants to renew. The first pull comes in
    /// the normal renewal window. Reverts when you never subscribed or were gifted (`NoSubscription`), when your paid time
    /// has run out (`TooLate`: subscribe instead) or when renewal is already on (`AlreadyRenewing`).
    /// @param plan The plan's Launcher key.
    /// @param maxPrice The most one renewal may pull from now on, in the smallest unit.
    function resume(bytes32 plan, uint64 maxPrice) external lock {
        Subscription memory s = _subs[plan][msg.sender];
        if (s.paidUntil == 0) revert NoSubscription();
        if (s.paidUntil <= block.timestamp) revert TooLate();
        if (s.renewing) revert AlreadyRenewing();
        s.renewing = true;
        s.maxPrice = maxPrice;
        _subs[plan][msg.sender] = s;
        emit Resumed(plan, msg.sender, maxPrice);
    }

    /// @notice Change the most one renewal may pull from you (for example after a price rise, to keep subscribing). It
    /// changes nothing else; renewal stays on or off as it was. Allowed after your paid time has run out too, so you can
    /// fix a renewal that was refused for its price inside the late edge of the window.
    /// @param plan The plan's Launcher key.
    /// @param maxPrice The new ceiling, in the smallest unit.
    function setMaxPrice(bytes32 plan, uint64 maxPrice) external lock {
        Subscription storage s = _subs[plan][msg.sender];
        if (s.paidUntil == 0) revert NoSubscription();
        s.maxPrice = maxPrice;
        emit MaxPriceSet(plan, msg.sender, maxPrice);
    }

    /// @notice Switch your own renewal off. Access stays to the end of what you paid (`paidUntil` is not touched) and
    /// nothing is refunded. Never blocked, not even by a pause. Reverts when you never subscribed or were gifted
    /// (`NoSubscription`) or renewal is already off (`NotRenewing`).
    /// @param plan The plan's Launcher key.
    function cancel(bytes32 plan) external lock {
        Subscription storage s = _subs[plan][msg.sender];
        if (s.paidUntil == 0) revert NoSubscription();
        if (!s.renewing) revert NotRenewing();
        s.renewing = false;
        emit Cancelled(plan, msg.sender, s.paidUntil);
    }

    // ================================================= anyone ========================================================

    /// @notice Pull one month of `subscriber`'s subscription to `plan`, in the window from 3 days before their paid time
    /// ends to 7 days after it (to 7 days after the last unpause, if that is later: a pause never ends a subscription). Anyone
    /// may call it; the dollars come only from `subscriber`, who agreed to renewals by subscribing and can stop them with
    /// `cancel`. It pulls the price in force, never more than the subscriber's `maxPrice` or their allowance, and moves the
    /// end to 30 days after the later of the old end and now, so a late renewal is never charged for days nobody could
    /// watch. The window closes the moment it succeeds: one pull per cycle. `renewable` says in advance whether it would go
    /// through, and why not.
    ///
    /// Operators. When a list of operators is set and the operators' slice is not zero, the first day of the window belongs
    /// to the operator whose turn it is (`operatorFor`, a round robin over the list, one turn per renewal): in it only that
    /// operator and the subscriber may renew (`SlotReserved` for anyone else, before anything is written). After it anyone
    /// may renew. The caller **earns the slice out of the platform's own part** when it is that operator, or any operator
    /// after the slot, and nobody earns otherwise (the subscriber, the creator, an app or a stranger), the platform keeping
    /// the whole part. The creator's side is the same in every case. `claimEarned` pays it out. The list is asked through one
    /// capped call and can never stop a renewal: a list that fails or answers nonsense means nobody earns and the slot is open.
    /// @param plan The plan's Launcher key.
    /// @param subscriber Whose subscription to renew.
    function renew(bytes32 plan, address subscriber) external lock {
        uint8 code = _renewOne(plan, subscriber, Memo(false, false));
        if (code != RENEW_OK) _refuseRenew(code);
    }

    /// @notice Renew up to `MAX_BATCH` subscriptions in one call, as separate `renew` calls from the caller would, and say what
    /// happened to each: `RENEW_OK` (0) or the `RENEW_*` code that stopped it (including `RENEW_TOKEN_REFUSED` for a
    /// subscriber the token refuses). A refused item changes nothing and never stops the others. Reverts, before anything,
    /// when paused (`Paused`) or with more than `MAX_BATCH` items (`TooManyItems`). The caller is the operator for every
    /// item, so do not call it through a contract that forwards: the forwarder would be the one that earns, and could not
    /// claim. A duplicate item answers `RENEW_TOO_EARLY` the second time. A token that moves other than the amount still
    /// reverts everything (`TokenMisbehaved`).
    /// @param items The renewals to try.
    /// @return results One code per item, in order.
    function renewMany(RenewItem[] calldata items) external lock whenNotPaused returns (uint8[] memory results) {
        if (items.length > MAX_BATCH) revert TooManyItems();
        results = new uint8[](items.length);
        Memo memory memo;
        for (uint256 i; i < items.length; ++i) {
            results[i] = _renewOne(items[i].plan, items[i].subscriber, memo);
        }
    }

    /// @notice Send what `who` has earned as a renewal operator, to `who`. Anyone may call it. Nothing is held back: what is
    /// earned is zeroed first, and a failure of any kind (a token that refuses `who`) restores it and blocks only this
    /// claim. Works while paused. `NothingToClaim` at zero.
    /// @param who The operator.
    /// @return paid What was sent.
    function claimEarned(address who) external lock returns (uint256 paid) {
        paid = _tally[who].earned;
        if (paid == 0) revert NothingToClaim();
        _tally[who].earned = 0; // only the earnings: served, missed and lastServedAt stay
        _send(who, paid);
        emit FeesClaimed(who, paid);
    }

    /// @notice Send what `plan`'s creator side has earned: into the project's pot (`Treasury.addRevenue`, so it belongs to
    /// the pot's holders pro rata, and the team reaches it only through its daily allowance), or to the address the runner
    /// chose if that still counts (`payoutOf`). Anyone may call it. What is owed is zeroed first and a failure of any kind
    /// restores it: the pot takes at least 1 dollar at a time and only when someone holds a Share, and until it can, the
    /// money stays owed and adds up.
    /// @param plan The plan's Launcher key.
    /// @return paid What was sent.
    function claim(bytes32 plan) external lock returns (uint256 paid) {
        paid = _owed[plan];
        if (paid == 0) revert NothingToClaim();
        ILauncherPlans.Project memory p = _requireKnown(plan);
        _owed[plan] = 0;
        Payout storage po = _payout[plan];
        if (_counts(po, p.treasury)) {
            _send(po.to, paid);
            emit Claimed(plan, po.to, paid, false);
        } else {
            _intoPot(p, paid);
            emit Claimed(plan, p.treasury, paid, true);
        }
    }

    /// @notice Send a bucket (Creaton's, the key keepers' or the storage keepers') to its sink. Anyone may call it. A bucket
    /// with no sink keeps what it has, safely, until it has one.
    /// @param bucket Which bucket.
    /// @return paid What was sent.
    function sweep(Bucket bucket) external lock returns (uint256 paid) {
        address sink = _sinks[uint8(bucket)];
        if (sink == address(0)) revert NoSink();
        Pools memory pl = _pools;
        paid = _poolOf(pl, bucket);
        if (paid == 0) revert NothingToClaim();
        if (bucket == Bucket.Platform) {
            pl.platform = 0;
        } else if (bucket == Bucket.Key) {
            pl.key = 0;
        } else {
            pl.storageKeepers = 0;
        }
        _pools = pl;
        _send(sink, paid);
        emit Swept(bucket, sink, paid);
    }

    // ================================================= internals =====================================================

    function _requireNotPaused() private view {
        if (paused) revert Paused();
    }

    function _enter() private {
        if (_locked) revert Reentrancy();
        _locked = true;
    }

    function _publish(bytes32 plan, uint32 number, uint64 price, uint8 flags, bytes32 lockHash, bytes32 listHash)
        private
    {
        uint64 now_ = uint64(block.timestamp);
        _items[plan][number] = Item({publishedAt: now_, price: price, flags: flags});
        lockOf[plan][number] = ItemLock(lockHash, listHash);
        emit ItemPublished(plan, number, price, flags, now_);
        emit ItemLockSet(plan, number, lockHash, listHash);
    }

    function _requireOwner() private view {
        if (msg.sender != owner) revert NotOwner();
    }

    /// @dev How open an item is, as one number where a lower number gives more away: free is 0, a price is the price, and
    /// not for sale (no price, or flagged) is the top. "Backers get this free" is not part of it: it is reversible and backing
    /// is not for good.
    function _rank(uint64 price, uint8 flags) private pure returns (uint256) {
        if (flags & FLAG_FREE != 0) return 0;
        return flags & FLAG_NOT_FOR_SALE != 0 ? type(uint256).max : _rank(price);
    }

    /// @dev The same for a pass or the subscription: zero (not offered) is the top.
    function _rank(uint64 price) private pure returns (uint256) {
        return price == 0 ? type(uint256).max : price;
    }

    /// @dev One signer of a Pair may publish only a post nobody can buy yet or get free: opening it is a queued change.
    function _requireClosed(uint64 price, uint8 flags) private pure {
        if (_rank(price, flags) != type(uint256).max) revert NeedsNotice();
    }

    /// @dev Split one pass price change of a Pair signer: the price written now (the new one when it gives nothing more away,
    /// the old one when it would) and the price to queue (`KEEP` when nothing is queued).
    function _gate(uint64 old, uint64 next) private pure returns (uint64 now_, uint64 queued) {
        return _rank(next) < _rank(old) ? (old, next) : (next, KEEP);
    }

    /// @dev Replace the plan's queued change with this one, in the runner seat it is queued in, due in `PRICE_NOTICE`.
    function _queue(bytes32 plan, address treasury, uint8 kind, uint32 target, uint64 a, uint64 b, uint64 c) private {
        uint64 due = uint64(block.timestamp) + PRICE_NOTICE;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 seat = uint64(ITreasurySales(treasury).agentEpoch()); // a count that moves once per hand-over
        queued[plan] = Queued(due, seat, target, kind, a, b, c);
        emit ChangeQueued(plan, kind, target, due);
    }

    function _changeItem(bytes32 plan, uint32 number, uint64 price, uint8 flags) private {
        Item storage it = _items[plan][number];
        it.price = price;
        it.flags = flags;
        emit ItemChanged(plan, number, price, flags);
    }

    /// @dev The monthly price rule (see `setSubscription`), for the runner and for a queued change that came due.
    function _changeSubscription(bytes32 plan, uint64 monthlyPrice) private {
        SubscriptionTerms memory t = _settled(_subTerms[plan]);
        if (t.price != 0 && monthlyPrice > t.price) {
            (t.pending, t.pendingAt) = (monthlyPrice, uint64(block.timestamp) + PRICE_NOTICE);
        } else {
            (t.price, t.pending, t.pendingAt) = (monthlyPrice, 0, 0);
        }
        _subTerms[plan] = t;
        emit SubscriptionPriceSet(plan, t.price, t.pending, t.pendingAt);
    }

    function _checkPrice(uint64 price) private pure {
        if (price != 0 && price < MIN_PRICE) revert PriceTooLow();
        if (price > MAX_PRICE) revert PriceTooHigh();
    }

    /// @dev The terms with a rise that is due (`pendingAt <= now`, inclusive) already applied.
    function _settled(SubscriptionTerms memory t) private view returns (SubscriptionTerms memory) {
        if (t.pending != 0 && t.pendingAt <= block.timestamp) (t.price, t.pending, t.pendingAt) = (t.pending, 0, 0);
        return t;
    }

    /// @dev The monthly price in force this second.
    function _priceNow(bytes32 plan) private view returns (uint64) {
        return _settled(_subTerms[plan]).price;
    }

    /// @dev The end of `months` more paid months: from the later of `paidUntil` and now, never more than `MAX_PREPAID` from
    /// now. It can only move forward from `paidUntil`.
    function _extend(uint64 paidUntil, uint256 months) private view returns (uint64) {
        uint256 base = paidUntil > block.timestamp ? paidUntil : block.timestamp;
        uint256 end = base + months * SUB_PERIOD;
        if (end > block.timestamp + MAX_PREPAID) revert TooFarAhead();
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint64(end); // a timestamp plus at most two years
    }

    /// @dev A uint256 ceiling as the uint64 the slot holds: no price can be above `MAX_PRICE`, so the top means "no limit".
    function _clamp(uint256 maxPrice) private pure returns (uint64) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return maxPrice > type(uint64).max ? type(uint64).max : uint64(maxPrice); // checked just above
    }

    /// @dev The one place that decides whether a renewal goes through; `renew` acts on it and `renewable` reports it. The
    /// order is the order of refusals: paused, no record, renewal off, the window (early edge, then late edge), the price
    /// (offered, within the subscriber's ceiling), then the subscriber's dollars and allowance. The late edge is the later of
    /// `paidUntil` and the last unpause, plus `RENEW_LATE`. Both edges are inclusive.
    function _renewState(bytes32 plan, address who, Subscription memory s) private view returns (uint8, uint64) {
        if (paused) return (RENEW_PAUSED, 0);
        if (s.paidUntil == 0) return (RENEW_NO_SUBSCRIPTION, 0);
        if (!s.renewing) return (RENEW_NOT_RENEWING, 0);
        if (block.timestamp + RENEW_EARLY < s.paidUntil) return (RENEW_TOO_EARLY, 0);
        uint256 from = s.paidUntil > unpausedAt ? s.paidUntil : unpausedAt;
        if (block.timestamp > from + RENEW_LATE) return (RENEW_TOO_LATE, 0);
        uint64 price = _priceNow(plan);
        if (price == 0) return (RENEW_NOT_OFFERED, 0);
        if (price > s.maxPrice) return (RENEW_PRICE_ABOVE_MAX, price);
        IERC20 token = IERC20(quote);
        if (token.balanceOf(who) < price) return (RENEW_BALANCE_TOO_LOW, price);
        if (token.allowance(who, address(this)) < price) return (RENEW_ALLOWANCE_TOO_LOW, price);
        return (RENEW_OK, price);
    }

    /// @dev The error that goes with a `RENEW_*` code.
    function _refuseRenew(uint8 reason) private pure {
        if (reason == RENEW_PAUSED) revert Paused();
        if (reason == RENEW_NO_SUBSCRIPTION) revert NoSubscription();
        if (reason == RENEW_NOT_RENEWING) revert NotRenewing();
        if (reason == RENEW_TOO_EARLY) revert TooEarly();
        if (reason == RENEW_TOO_LATE) revert TooLate();
        if (reason == RENEW_NOT_OFFERED) revert NotOffered();
        if (reason == RENEW_PRICE_ABOVE_MAX) revert PriceAboveMax();
        if (reason == RENEW_BALANCE_TOO_LOW) revert BalanceTooLow();
        if (reason == RENEW_ALLOWANCE_TOO_LOW) revert AllowanceTooLow();
        if (reason == RENEW_TOKEN_REFUSED) revert TransferFailed();
        if (reason == RENEW_RESERVED) revert SlotReserved();
        assert(false); // unreachable: a code added without its branch is a loud panic, never a wrong readable error
    }

    /// @dev The one path of a renewal, for `renew` and `renewMany`: the state (codes 1 to 9), then who earns (code 11), then
    /// the pull (code 10), then the writes. Every refusal returns before anything is written.
    function _renewOne(bytes32 plan, address subscriber, Memo memory memo) private returns (uint8 code) {
        Subscription memory s = _subs[plan][subscriber];
        uint64 price;
        (code, price) = _renewState(plan, subscriber, s);
        if (code != RENEW_OK) return code;
        address earner;
        uint8 role;
        (code, earner, role) = _decide(plan, subscriber, s, memo);
        if (code != RENEW_OK) return code;
        if (!_tryPull(subscriber, price)) return RENEW_TOKEN_REFUSED;
        _noteMiss(plan, subscriber, s);
        s.paidUntil = _extend(s.paidUntil, 1);
        ++s.renewals;
        _accrue(plan, price, earner, role, subscriber);
        _subs[plan][subscriber] = s;
        emit Renewed(plan, subscriber, msg.sender, s.paidUntil, price);
    }

    /// @dev Count a miss for the operator the list picked for this turn, when someone else makes it after the first day. Only
    /// reached by a renewal that is going through (after the pull), before `renewals` moves, so the pick is the turn's own.
    /// A miss needs all of: the first day is over; the caller is not the subscriber (a person who renews their own spent the
    /// turn, nobody missed it); and the whole first day lay after the last unpause (a pause stopped everyone from renewing, so
    /// a pause the owner caused never blames an operator). The first condition changes no answer (inside the first day
    /// `_decide` lets through only the assigned operator and the subscriber, and both are excluded below); it keeps the
    /// renewal an operator makes in its own first day from asking the list a second time, which a test counts. With no list,
    /// no slice or a pick that fails, `_assigned` answers zero without asking and nothing is counted. The assigned operator
    /// renewing it themself is service, not a miss.
    function _noteMiss(bytes32 plan, address subscriber, Subscription memory s) private {
        if (
            block.timestamp + TAKEOVER_BEFORE < s.paidUntil || msg.sender == subscriber
                || s.paidUntil < unpausedAt + RENEW_EARLY
        ) return;
        address assigned = _assigned(plan, subscriber, s.renewals);
        if (assigned == address(0) || assigned == msg.sender) return;
        uint32 missed = _tally[assigned].missed;
        if (missed != type(uint32).max) _tally[assigned].missed = missed + 1;
        emit Missed(assigned, plan, subscriber, msg.sender);
    }

    /// @dev Who earns this renewal, and whether the caller may make it. `renewBps` is read now, in the call that uses it. In
    /// the first day of the window (`now + TAKEOVER_BEFORE < paidUntil`) the operator the set picked (`_assigned`, the same
    /// answer `operatorFor` gives) earns; the subscriber may renew and nobody earns; anyone else is refused with
    /// `RENEW_RESERVED`. A pick that failed or answered zero, no set and no slice leave the slot open to anyone, earning
    /// nothing. After the slot, a caller the set says is an operator earns. The roles are `ROLE_SLOT` and `ROLE_TAKEOVER`;
    /// zero is nobody.
    function _decide(bytes32 plan, address subscriber, Subscription memory s, Memo memory memo)
        private
        view
        returns (uint8 code, address earner, uint8 role)
    {
        if (block.timestamp + TAKEOVER_BEFORE < s.paidUntil) {
            address assigned = _assigned(plan, subscriber, s.renewals);
            if (assigned == msg.sender) return (RENEW_OK, assigned, ROLE_SLOT);
            if (assigned != address(0) && msg.sender != subscriber) return (RENEW_RESERVED, address(0), 0);
        } else if (_isOperator(memo)) {
            return (RENEW_OK, msg.sender, ROLE_TAKEOVER);
        }
        return (RENEW_OK, address(0), 0);
    }

    /// @dev Who the set picked for this turn of the subscription: zero with no set, with no slice, or when the set fails or
    /// answers anything but a non-zero address. Shared by `operatorFor` and the renewal. `seed` is a hash of the plan and the
    /// subscriber, shifted down 32 bits so that adding the turn counter cannot overflow, plus `renewals` (read before this
    /// renewal adds one): consecutive turns of one subscription walk the list in order, and a late renewer cannot choose the
    /// next operator (time is not in it).
    function _assigned(bytes32 plan, address subscriber, uint32 renewals) private view returns (address) {
        address set = operators;
        if (set == address(0) || _carve.renewBps == 0) return address(0);
        uint256 seed = (uint256(keccak256(abi.encode(plan, subscriber))) >> 32) + renewals;
        (bool ok, uint256 word) = _ask(set, IOperatorSet.pick.selector, seed);
        // forge-lint: disable-next-line(unsafe-typecast)
        return ok && word != 0 && word >> 160 == 0 ? address(uint160(word)) : address(0);
    }

    /// @dev Whether the caller earns as an operator after the slot: there is a set and a slice, and the set says (a clean
    /// "true") the caller is on the list. Asked once per call of `renew` or `renewMany`, at the first item that needs it.
    function _isOperator(Memo memory memo) private view returns (bool) {
        if (!memo.asked) {
            memo.asked = true;
            address set = operators;
            if (set != address(0) && _carve.renewBps != 0) {
                (bool ok, uint256 word) = _ask(set, IOperatorSet.isOperator.selector, uint160(msg.sender));
                memo.isOperator = ok && word == 1;
            }
        }
        return memo.isOperator;
    }

    /// @dev The only way the sales contract talks to the set: one `staticcall` with `SET_GAS`, an answer of exactly 32 bytes.
    /// A revert, running out of gas, no code, a short or a long answer all come back as `ok == false` (a long answer is
    /// never copied). A caller who starves the call of gas cannot finish the renewal that follows it.
    function _ask(address set, bytes4 selector, uint256 arg) private view returns (bool ok, uint256 word) {
        assembly ("memory-safe") {
            mstore(0x00, selector)
            mstore(0x04, arg)
            ok := staticcall(SET_GAS, set, 0x00, 0x24, 0x00, 0x20)
            ok := and(ok, eq(returndatasize(), 0x20))
            word := mload(0x00)
        }
    }

    function _checkItem(uint64 price, uint8 flags) private pure {
        _checkPrice(price);
        if (flags > (FLAG_FREE | FLAG_BACKERS_FREE | FLAG_NOT_FOR_SALE)) revert BadFlags();
    }

    /// @dev The caps, and the rule that nothing may be held that nobody can claim: a key or storage part needs its sink.
    function _checkSplit(uint256 platformBps, uint256 keyBps, uint256 storageBps) private view {
        if (platformBps > MAX_PART_BPS || keyBps > MAX_PART_BPS || storageBps > MAX_PART_BPS) revert BadSplit();
        if (platformBps + keyBps + storageBps > MAX_CUT_BPS) revert BadSplit();
        Carve memory c = _carve;
        if (platformBps < c.renewBps || platformBps < c.relayBps) revert BadSplit(); // the slices come out of this part
        if ((keyBps != 0 && _sinks[1] == address(0)) || (storageBps != 0 && _sinks[2] == address(0))) revert NoSink();
    }

    /// @dev The operators' slices come out of the platform's part, so neither may be above it as it stands now.
    function _checkCarve(uint256 renewBps, uint256 relayBps) private view {
        uint256 platformBps = _split.platformBps;
        if (renewBps > platformBps || relayBps > platformBps) revert BadSplit();
    }

    /// @dev A set is none (zero), or a contract that is not this one or the dollar.
    function _checkOperators(address set) private view {
        if (set == address(this) || set == quote || (set != address(0) && set.code.length == 0)) revert BadAddress();
    }

    /// @dev A sink may not be this contract or the dollar (both would trap what is swept); a key or storage sink must be a
    /// contract (the networks' pay-in), or zero for "none yet".
    function _checkSinkAddress(bool mustBeContract, address sink) private view {
        if (sink == address(this) || sink == quote) revert BadAddress();
        if (mustBeContract && sink != address(0) && sink.code.length == 0) revert BadAddress();
    }

    /// @dev A new sink for `bucket`: a valid address, and never zero while its part of the split is not.
    function _checkSink(Bucket bucket, address sink) private view {
        _checkSinkAddress(bucket != Bucket.Platform, sink);
        Split memory s = _split;
        uint256 part = bucket == Bucket.Key ? s.keyBps : bucket == Bucket.Storage ? s.storageBps : 0;
        if (sink == address(0) && part != 0) revert NoSink();
    }

    /// @dev The one place the price is divided: every buy and `splitOf` use it, so what the buyer is shown is what is taken.
    function _divide(uint256 price, Split memory s)
        private
        pure
        returns (uint256 creator, uint256 platform, uint256 key, uint256 storageKeepers)
    {
        platform = price * s.platformBps / BPS;
        key = price * s.keyBps / BPS;
        storageKeepers = price * s.storageBps / BPS;
        creator = price - platform - key - storageKeepers;
    }

    /// @dev The buyer's two ceilings, checked against the rule in force now: the price, and what the three parts taken may
    /// add up to (the rule, not this sale's rounded parts, because the rule is what the owner can change).
    function _checkCeilings(uint256 price, uint256 maxPrice, uint16 maxCutBps) private view {
        if (price > maxPrice) revert PriceAboveMax();
        Split memory s = _split;
        if (uint256(s.platformBps) + s.keyBps + s.storageBps > maxCutBps) revert CutAboveMax();
    }

    // ---- the buys, for the caller (`buyItem` and the others) and for a signed order (`buyFor`): one body each, so what the buyer
    // is shown is what is taken however the buy arrives. `payer` is whose dollars are taken and who the events name;
    // `relayer` is who submitted a signed order (zero for a buy the payer made).

    function _buyItem(
        address payer,
        address relayer,
        bytes32 plan,
        uint32 number,
        address to,
        uint256 maxPrice,
        uint16 maxCutBps
    ) private {
        if (to == address(0)) revert BadAddress();
        _requireKnown(plan);
        if (number >= itemCount[plan]) revert UnknownItem();
        Item memory it = _items[plan][number];
        if (it.flags & FLAG_FREE != 0 || _owns(plan, to, number) || _passCovers(_passes[plan][to], it.publishedAt)) {
            revert AlreadyOwned();
        }
        if (it.price == 0 || it.flags & FLAG_NOT_FOR_SALE != 0) revert NotForSale();
        _checkCeilings(it.price, maxPrice, maxCutBps);
        _payIn(payer, it.price);
        _accrue(plan, it.price, relayer, ROLE_RELAYED, payer);
        _bought[plan][to][number >> 8] |= uint256(1) << (number & 255);
        emit ItemBought(plan, to, payer, number, it.price);
    }

    function _buyPass(
        address payer,
        address relayer,
        bytes32 plan,
        Scope scope,
        address to,
        uint256 maxPrice,
        uint16 maxCutBps
    ) private {
        if (to == address(0)) revert BadAddress();
        _requireKnown(plan);
        Pass memory a = _passes[plan][to];
        if (!_passAdds(plan, scope, a)) revert AlreadyOwned();
        PassPrices memory pp = _passPrices[plan];
        uint64 price = scope == Scope.SoFar ? pp.soFar : scope == Scope.SoFarPlusYear ? pp.soFarPlusYear : pp.forever;
        if (price == 0) revert NotOffered();
        _checkCeilings(price, maxPrice, maxCutBps);
        _payIn(payer, price);
        _accrue(plan, price, relayer, ROLE_RELAYED, payer);
        uint64 now_ = uint64(block.timestamp);
        if (scope == Scope.SoFar) {
            a.soFarAt = now_;
        } else if (scope == Scope.SoFarPlusYear) {
            a.yearAt = now_;
        } else {
            a.foreverAt = now_;
        }
        _passes[plan][to] = a;
        emit PassBought(plan, to, payer, scope, price, now_);
    }

    function _subscribe(address payer, address relayer, bytes32 plan, uint256 maxPrice, uint16 maxCutBps) private {
        _requireKnown(plan);
        uint64 price = _priceNow(plan);
        if (price == 0) revert NotOffered();
        _checkCeilings(price, maxPrice, maxCutBps);
        Subscription memory s = _subs[plan][payer];
        s.paidUntil = _extend(s.paidUntil, 1);
        _payIn(payer, price);
        _accrue(plan, price, relayer, ROLE_RELAYED, payer);
        s.maxPrice = _clamp(maxPrice);
        s.renewing = true;
        _subs[plan][payer] = s;
        emit Subscribed(plan, payer, s.paidUntil, price, s.maxPrice);
    }

    function _giftMonths(
        address payer,
        address relayer,
        bytes32 plan,
        address to,
        uint8 months,
        uint256 maxPricePerMonth,
        uint16 maxCutBps
    ) private {
        if (to == address(0)) revert BadAddress();
        if (months == 0 || months > MAX_GIFT_MONTHS) revert BadMonths();
        _requireKnown(plan);
        uint64 price = _priceNow(plan);
        if (price == 0) revert NotOffered();
        _checkCeilings(price, maxPricePerMonth, maxCutBps);
        Subscription memory s = _subs[plan][to];
        s.paidUntil = _extend(s.paidUntil, months);
        uint256 total = uint256(price) * months;
        _payIn(payer, total);
        _accrue(plan, total, relayer, ROLE_RELAYED, payer);
        _subs[plan][to] = s; // `renewing` and `maxPrice` are the person's own, never touched by a gift
        emit Gifted(plan, to, payer, months, s.paidUntil, total);
    }

    /// @dev Take `amount` from `from`: refuse first with a readable error, then pull.
    function _payIn(address from, uint256 amount) private {
        IERC20 token = IERC20(quote);
        if (token.balanceOf(from) < amount) revert BalanceTooLow();
        if (token.allowance(from, address(this)) < amount) revert AllowanceTooLow();
        _pull(from, amount);
    }

    /// @dev Pull `amount` from `from` and insist that exactly that much arrived (a token that keeps a fee, or one that is
    /// re-entered mid-transfer, fails here and nothing is taken). Only ever the caller, or a subscriber who agreed to be
    /// pulled from in a renewal, never anyone else's dollars.
    function _pull(address from, uint256 amount) private {
        IERC20 token = IERC20(quote);
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(from, address(this), amount);
        uint256 afterBal = token.balanceOf(address(this));
        if (afterBal < before || afterBal - before != amount) revert TokenMisbehaved();
    }

    /// @dev `_pull` for a renewal: a token that refuses the transfer (a frozen address, a stopped token) is `false`, so one
    /// subscriber cannot stop a batch; a token that moves anything but `amount` still reverts everything.
    function _tryPull(address from, uint256 amount) private returns (bool ok) {
        IERC20 token = IERC20(quote);
        uint256 before = token.balanceOf(address(this));
        ok = token.trySafeTransferFrom(from, address(this), amount);
        uint256 afterBal = token.balanceOf(address(this));
        if (afterBal < before || afterBal - before != (ok ? amount : 0)) revert TokenMisbehaved();
    }

    /// @dev Write down the parts of `price`. No dollar moves here. With an `earner` the slice of the price, rounded down and never
    /// more than the platform's part, moves from the platform's part to what the earner has earned: `renewBps` for the
    /// operators of a renewal (role `ROLE_SLOT` or `ROLE_TAKEOVER`), `relayBps` for a relayer of a signed buy (role
    /// `ROLE_RELAYED`). The creator, key and storage parts are the same either way (the creator keeps the dust), and all parts
    /// add up to the price. A buy nobody relayed, and one whose slice is zero, earn nothing and write nothing for it.
    function _accrue(bytes32 plan, uint256 price, address earner, uint8 role, address payer) private {
        (uint256 creator, uint256 platform, uint256 key, uint256 storageKeepers) = _divide(price, _split);
        // forge-lint: disable-start(unsafe-typecast)
        // Every part is at most the price, which is at most `MAX_PRICE` (a later step multiplies it by at most 12).
        _owed[plan] += uint128(creator);
        if (earner != address(0)) {
            Carve memory c = _carve;
            uint256 part = price * (role == ROLE_RELAYED ? c.relayBps : c.renewBps) / BPS;
            if (part > platform) part = platform;
            if (part != 0) {
                platform -= part;
                Tally memory t = _tally[earner];
                t.earned += uint128(part);
                // Service is a renewal made as an operator for someone else: not a relayed buy, not an operator renewing their
                // own subscription. A part that rounds to zero is not counted.
                if (role != ROLE_RELAYED && payer != earner) {
                    if (t.served != type(uint32).max) ++t.served;
                    t.lastServedAt = uint64(block.timestamp);
                }
                _tally[earner] = t;
                emit Earned(earner, plan, payer, part, role);
            }
        }
        if (platform | key | storageKeepers != 0) {
            Pools memory pl = _pools;
            pl.platform += uint80(platform);
            pl.key += uint80(key);
            pl.storageKeepers += uint80(storageKeepers);
            _pools = pl;
        }
        // forge-lint: disable-end(unsafe-typecast)
    }

    /// @dev Send dollars out and insist that exactly that much left the balance.
    function _send(address to, uint256 amount) private {
        IERC20 token = IERC20(quote);
        uint256 before = token.balanceOf(address(this));
        token.safeTransfer(to, amount);
        uint256 afterBal = token.balanceOf(address(this));
        if (afterBal > before || before - afterBal != amount) revert TokenMisbehaved();
    }

    /// @dev Add `amount` to the project's pot and insist that exactly that much left the balance. A refusal by the pot is
    /// turned into a reason the caller can read.
    function _intoPot(ILauncherPlans.Project memory p, uint256 amount) private {
        IERC20 token = IERC20(quote);
        uint256 before = token.balanceOf(address(this));
        token.forceApprove(p.treasury, amount);
        try ITreasurySales(p.treasury).addRevenue(amount) {}
        catch {
            _refuse(p, amount);
        }
        uint256 afterBal = token.balanceOf(address(this));
        if (afterBal > before || before - afterBal != amount) revert TokenMisbehaved();
    }

    function _refuse(ILauncherPlans.Project memory p, uint256 amount) private view {
        try ITreasurySales(p.treasury).MIN_REVENUE() returns (uint256 min) {
            if (amount < min) revert BelowPotMinimum();
        } catch {}
        try ISalesSupply(p.shares).totalSupply() returns (uint256 backers) {
            if (backers == 0) {
                try ISalesSupply(p.team).totalSupply() returns (uint256 team) {
                    if (team == 0) revert PotHasNoBackers();
                } catch {}
            }
        } catch {}
        revert PotRefused();
    }

    /// @dev Whether the payout address still counts: it is set, and the person who set it is still the runner, in the very
    /// seat they set it in. A seat that was handed over and handed back is a new seat (the count moved on).
    function _counts(Payout storage po, address treasury) private view returns (bool) {
        if (po.to == address(0)) return false;
        ITreasurySales t = ITreasurySales(treasury);
        return t.runner() == po.setBy && t.agentEpoch() == po.setSeat;
    }

    function _owns(bytes32 plan, address user, uint32 number) private view returns (bool) {
        return _bought[plan][user][number >> 8] & (uint256(1) << (number & 255)) != 0;
    }

    /// @dev Whether the passes `a` reach a post published (or a period started) at `t`. Everything reaches by time, so one
    /// rule serves items and periods: a pass reaches what is at or before its buy, and the second one 365 days past it.
    function _passCovers(Pass memory a, uint256 t) private pure returns (bool) {
        return a.foreverAt != 0 || (a.yearAt != 0 && t <= uint256(a.yearAt) + PASS_WINDOW)
            || (a.soFarAt != 0 && t <= a.soFarAt);
    }

    /// @dev Whether buying `scope` now would add something to what `a` already reaches (the rule of `buyPass`).
    function _passAdds(bytes32 plan, Scope scope, Pass memory a) private view returns (bool) {
        if (a.foreverAt != 0) return false; // nothing is left to add
        if (scope == Scope.Forever) return true;
        uint32 count = itemCount[plan];
        uint64 newest = count == 0 ? 0 : _items[plan][count - 1].publishedAt;
        if (scope == Scope.SoFar) return count != 0 && !_passCovers(a, newest);
        return a.yearAt == 0 || newest > uint256(a.yearAt) + PASS_WINDOW;
    }

    function _poolOf(Pools memory pl, Bucket bucket) private pure returns (uint256) {
        if (bucket == Bucket.Platform) return pl.platform;
        return bucket == Bucket.Key ? pl.key : pl.storageKeepers;
    }

    /// @dev A known plan in this contract's dollar; reverts otherwise.
    function _requireKnown(bytes32 plan) private view returns (ILauncherPlans.Project memory p) {
        p = _plan(plan);
        if (p.treasury == address(0)) revert UnknownPlan();
        if (!_sameDollar(p.treasury)) revert WrongDollar();
    }

    /// @dev The plan's runner, a known plan in this contract's dollar; reverts otherwise. Returns the plan's Treasury.
    function _requireRunner(bytes32 plan) private view returns (address treasury) {
        bool signer;
        (treasury, signer) = _requireSeller(plan);
        if (signer) revert NotSeller();
    }

    /// @dev The plan's runner, or one signer of its Pair (`signer` true), on a known plan in this contract's dollar; reverts
    /// otherwise. Returns the plan's Treasury.
    function _requireSeller(bytes32 plan) private view returns (address treasury, bool signer) {
        treasury = _requireKnown(plan).treasury;
        address runner = ITreasurySales(treasury).runner();
        if (runner == msg.sender) return (treasury, false);
        if (!_isSigner(runner, msg.sender)) revert NotSeller();
        return (treasury, true);
    }

    function _why(address user, bytes calldata id) private view returns (uint8) {
        if (id.length != CONTENT_ID_LENGTH || user == address(0)) return REASON_NONE;
        bytes32 plan = bytes32(id[:32]);
        uint32 tail = uint32(bytes4(id[32:36]));
        ILauncherPlans.Project memory p = _plan(plan);
        if (p.treasury == address(0) || !_sameDollar(p.treasury)) return REASON_NONE;
        if (tail & ITEM_BIT != 0) return _whyItem(user, plan, tail & ~ITEM_BIT, p);
        return _whyPeriod(user, plan, tail, id, p);
    }

    /// @dev Item rows, cheapest first: free, bought, pass, subscription, backing, the plan's team.
    function _whyItem(address user, bytes32 plan, uint32 number, ILauncherPlans.Project memory p)
        private
        view
        returns (uint8)
    {
        if (number >= itemCount[plan]) return REASON_NONE;
        Item memory it = _items[plan][number];
        if (it.flags & FLAG_FREE != 0) return REASON_FREE;
        if (_owns(plan, user, number)) return REASON_BOUGHT;
        if (_passCovers(_passes[plan][user], it.publishedAt)) return REASON_PASS;
        if (_subs[plan][user].paidUntil > block.timestamp) return REASON_SUBSCRIPTION;
        if (it.flags & FLAG_BACKERS_FREE != 0 && _backedWhenPublished(user, plan, p.launchedAt, it.publishedAt)) {
            return REASON_BACKING;
        }
        return _isSeller(p.treasury, user) ? REASON_SELLER : REASON_NONE;
    }

    /// @dev Period rows: subscription, pass, backing, the plan's team; a period that has not started is closed to everyone.
    function _whyPeriod(address user, bytes32 plan, uint32 period, bytes calldata id, ILauncherPlans.Project memory p)
        private
        view
        returns (uint8)
    {
        if (period > _periodAt(p.launchedAt)) return REASON_NONE; // a period that has not started is closed to everyone
        if (_subs[plan][user].paidUntil > block.timestamp) return REASON_SUBSCRIPTION;
        if (_passCovers(_passes[plan][user], p.launchedAt + uint256(period) * periodSeconds)) return REASON_PASS;
        if (!_periodBackersOff[plan] && _planAccessSays(user, id)) return REASON_BACKING;
        return _isSeller(p.treasury, user) ? REASON_SELLER : REASON_NONE;
    }

    /// @dev Whether `PlanAccess` says `user` backs the plan in the period that contains `publishedAt`.
    function _backedWhenPublished(address user, bytes32 plan, uint64 launchedAt, uint64 publishedAt)
        private
        view
        returns (bool)
    {
        uint256 k = (publishedAt - launchedAt) / periodSeconds;
        if (k > type(uint32).max) k = type(uint32).max;
        // forge-lint: disable-next-line(unsafe-typecast)
        return _planAccessSays(user, abi.encodePacked(plan, uint32(k))); // `k` clamped just above
    }

    function _planAccessSays(address user, bytes memory id) private view returns (bool) {
        try planAccess.hasAccess(user, id) returns (bool ok) {
            return ok;
        } catch {
            return false;
        }
    }

    /// @dev Whether `user` is the plan's current runner or, when the runner is a Pair the Launcher made, one of its two
    /// signers. The row reads the runner now: a person who handed the seat over loses it.
    function _isSeller(address treasury, address user) private view returns (bool) {
        address runner;
        try ITreasurySales(treasury).runner() returns (address r) {
            runner = r;
        } catch {
            return false;
        }
        return user == runner || _isSigner(runner, user);
    }

    /// @dev Whether `runner` is a Pair the Launcher made and `user` is one of its two signers. The registry check comes
    /// first: it is what stops `first()` being called on an address with no code, or on a contract that only plays a Pair.
    function _isSigner(address runner, address user) private view returns (bool) {
        try ILauncherSales(address(launcher)).isPair(runner) returns (bool isPair) {
            if (!isPair) return false;
        } catch {
            return false;
        }
        try ISalesPair(runner).first() returns (address a) {
            if (a == user) return true;
        } catch {}
        try ISalesPair(runner).second() returns (address b) {
            if (b == user) return true;
        } catch {}
        return false;
    }

    function _sameDollar(address treasury) private view returns (bool) {
        try ITreasurySales(treasury).quote() returns (address q) {
            return q == quote;
        } catch {
            return false;
        }
    }

    /// @dev The plan, or a zeroed record for an unknown one (the Launcher reverts; this turns that into "no").
    function _plan(bytes32 plan) private view returns (ILauncherPlans.Project memory p) {
        try launcher.projectByKey(plan) returns (ILauncherPlans.Project memory found) {
            p = found;
        } catch {}
    }

    /// @dev The period a plan is in now, as `PlanAccess` works it out (saturating at the top of a uint32).
    function _periodAt(uint64 launchedAt) private view returns (uint32) {
        uint256 n = (block.timestamp - launchedAt) / periodSeconds;
        if (n > type(uint32).max) return type(uint32).max;
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(n); // checked just above
    }
}
