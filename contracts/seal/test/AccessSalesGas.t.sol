// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {Launcher} from "pot/Launcher.sol";
import {Parts} from "pot/Parts.sol";
import {PlayDollar} from "pot/PlayDollar.sol";
import {Treasury} from "pot/Treasury.sol";
import {PlanAccess, ILauncherPlans} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {OperatorSet} from "../src/OperatorSet.sol";
import {AccessSalesAbiReader} from "./AccessSalesAbiReader.sol";
import {_lock, _list, _itemIn} from "./AccessSalesFixture.sol";

/// @notice A contract that does nothing, called once in `setUp` to find out whether forge is running every call as a
/// transaction of its own (`--isolate`, `--gas-report`).
contract GasProbe {
    event Ping();

    /// @dev Changes nothing, but is not `view`: forge runs only calls that may change state as transactions.
    function ping() external {
        emit Ping();
    }
}

/// @notice Step 7 of docs/next-version/ACCESS-AND-PAYMENTS.md: what every call of `AccessSales` costs, measured, and a
/// ceiling for each (section 3.12 of the design prints the same numbers).
///
/// How it is measured. The world is built in `setUp`, which forge runs as its own call and commits; every test then makes
/// **one** call as its very first action, so that every account and storage slot it reads is cold, as in a transaction
/// of its own (`vm.cool` does not do this: it leaves the account warm and measured about 4,000 gas too low, so no test uses
/// it; a state the world lacks is built in `setUp` too, as the contracts `untouched` and `paused`). The dollar is
/// `PlayDollar`, the token of the test network (an ordinary ERC-20 with no switches; the mock the other tests use reads
/// about eight more slots on every transfer, eight cold reads or about 17,000 gas). The gas is `gasleft()` taken around the
/// call, so it is what the call costs **inside** a transaction: a real transaction adds 21,000 and 16 per non-zero byte of
/// calldata, and does not pay the 2,600 this test pays to reach the contract cold (14,000 to 18,000 more in all, as the
/// receipts on anvil showed: section 3.12).
///
/// How it is pinned. Each test carries the number measured on `solc 0.8.37`, 200 optimizer runs, `via_ir`, `cancun`,
/// and fails when the call costs more than that plus `HEADROOM_PCT` percent. A change that makes a call heavier fails
/// here, and its author must either lighten it or write the new number (and the new row of 3.12) down on purpose. The
/// last test holds the **list** to the interface: a new state-changing function has no pin until someone writes one.
/// Under `--isolate` and `--gas-report`, which run every call as a transaction of its own, `setUp` notices (`isolated`) and
/// each pin SKIPS its test (shown as skipped, never as passed): the pins are for the default mode, which is what CI runs,
/// and a run that checked nothing must not look green.
///
/// What changed with the renewal operators (docs/next-version/OPERATOR-RENEWALS.md), written down on purpose. Every older call
/// costs 110 to 620 more: six new functions lengthen the selector dispatch (about 176 on every call), `subscribe` reads and
/// writes one more field of the same slot (+233 on top), and `proposeSplit` and `applySplit` read the operators' slice
/// (+2,100 cold) to keep the platform's part above it. `renew` with no list costs 3,360 more (the list pointer and the slice are
/// read: two cold slots, and the decision) and `renewable` 2,840 more; with a list, a renewal by an operator costs 13,400
/// (a later earning) or 30,500 (the first earning of an address: one new storage slot) more than one with no list, and one by a
/// non-operator 5,250 more (the question to the list). Deploying costs 905,000 more (the code is 4,500 bytes longer).
///
/// What changed with the signed buy (OPERATOR-RENEWALS.md section 8). The four buys are now thin wrappers over one body each
/// that `buyFor` shares (the payer and the relayer are arguments): they cost 73 (`buyItem`, `buyPass`, `subscribe`) to 192
/// (`giftMonths`) more, the extra dispatch entry and the extra arguments. Deploying costs 1,470,000 more: the sales contract
/// is 2,600 bytes longer and its constructor creates the `AccessOrders` contract (4,533 bytes, about 910,000 of the gas).
/// `buyFor` is pinned in `AccessOrdersGas.t.sol`, where its world is.
///
/// What changed with the per-operator tally (docs/next-version/LOCK-AND-KEEPER.md, B2), written down on purpose. The earnings
/// word became one storage slot of four numbers (earned, served, missed, last served), so an earning writes the same slot as
/// before and a renewal by an operator in its own slot costs no more (it measures 94,209, below the old pin). A renewal after
/// the first day now asks the list once more who held the turn (`pick`, about 5,000) and writes that operator's `missed` count
/// (22,100 the first time, in a slot of its own) and a `Missed` log (about 2,000): the takeover renewals and `renewMany` cost
/// 28,000 to 31,000 more with a list (a non-operator's takeover 74,510 to 102,049; an operator's 96,200 to 105,189; `renewMany`
/// one item 95,589 to 104,599). `renew` with no list costs 863 more (the pause check reads `unpausedAt`), `claimEarned` 55
/// more, and deploying 198,505 more (the code is 989 bytes longer: 30,842 to 31,831). The ten-item batch pin was 262,095 and
/// measures 250,522: its items are in their own slots, where nothing is missed. The pins that did not move are within the
/// headroom of what they were.
///
/// What changed with the published lock (docs/next-version/LOCK-AND-KEEPER.md, A1), written down on purpose. Every item now
/// writes two storage words (the sha256 of its lock file and of its list file: 2 x 22,100 cold) and a second log
/// (`ItemLockSet`, about 2,300) and takes two more arguments (64 calldata bytes), so `publishItem` costs 47,204 (first on a
/// plan: 89,087 to 136,291) and 47,143 (next: 71,987 to 119,130) more, and each item of `publishItems` about 47,000 more (ten:
/// 310,562 to 780,153: 46,900 an item, and the memory of ten structs of four words). The three new calls are new pins: `queueLock`
/// 91,493 when nothing was queued before (two storage words, and the runner, the treasury and its seat are read cold),
/// `applyLock` 19,938 and `cancelLock` 12,915. Deploying costs 297,670 more (the code is 1,474 bytes longer: 31,831 to 33,314).
contract AccessSalesGasTest is Test, AccessSalesAbiReader {
    uint256 internal constant HEADROOM_PCT = 5;
    uint32 internal constant UNIT = 7 days;
    uint64 internal constant MONTH = 30 days;
    uint256 internal constant T0 = 1_700_000_000;
    uint256 internal constant D = 1e6;
    uint8 internal constant FREE = 1;
    uint8 internal constant BACKERS = 2;
    uint32 internal constant ITEM_BIT = 0x80000000;
    uint64 internal constant MIN = 100_000;
    uint256 internal constant NO_LIMIT = type(uint256).max;

    PlayDollar internal usd;
    Launcher internal launcher;
    PlanAccess internal access;
    AccessSales internal sales;
    /// @dev A second contract with one post up (plan N) and nothing else: no sale, no dollars held, no proposal, no offer of
    /// its key. Its first sale, first proposal and first offer write slots from zero.
    AccessSales internal untouched;
    /// @dev A third, paused by its owner.
    AccessSales internal paused;
    /// @dev A fourth, with a list of four renewal operators and the operators' slice at 2% in force, and 14 subscribers of
    /// plan A (twelve `os`, `slotSub` and `slotSub2`) who all paid at T0: on day 27 their first day of the renewal window
    /// belongs to the operator whose turn it is, on day 28 it is takeover. `opB` has already earned once (an operator's
    /// second earning writes no new slot).
    AccessSales internal operated;
    /// @dev The list of operators that `operated` asks, and that `sales` and `untouched` have proposed (not applied).
    OperatorSet internal opSet;
    address[4] internal ops;
    address[12] internal os;
    address internal slotSub;
    address internal slotSub2;
    address internal slotOp;
    address internal slotOp2;
    address internal batchCaller;
    /// @dev True when forge runs each call as a transaction of its own: the numbers are then not comparable to the pins, and
    /// `_pin` skips the test.
    bool internal isolated;

    /// @dev What an operator earns on a renewal of `operated`: 2% of the 8.00 plan A subscription.
    uint256 internal constant OPERATOR_SLICE = 8 * D * 200 / 10_000;

    address internal admin = makeAddr("admin");
    address internal salesOwner = makeAddr("salesOwner");
    address internal newOwner = makeAddr("newOwner");
    address internal platformSink = makeAddr("platformSink");
    address internal payoutTo = makeAddr("payoutTo");
    address internal founderA = makeAddr("founderA");
    address internal founderB = makeAddr("founderB");
    address internal founderC = makeAddr("founderC");
    address internal founderN = makeAddr("founderN");
    address internal founderP = makeAddr("founderP");
    address internal founderQ = makeAddr("founderQ");
    address internal gina = makeAddr("gina");
    address internal hank = makeAddr("hank");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal dave = makeAddr("dave");
    address internal eve = makeAddr("eve");
    address internal frank = makeAddr("frank");
    address internal gus = makeAddr("gus");
    address internal ivy = makeAddr("ivy");

    // The plans. A is busy (items, a pass, a subscriber, a backer, owed money) and run by one person. B and C are run by a
    // Pair of two signers; B has one change waiting in the queue, C has none. N has nothing yet. P has prices and no sale.
    // Q has an applied payout address and one sale.
    bytes32 internal planA;
    bytes32 internal planB;
    bytes32 internal planC;
    bytes32 internal planN;
    bytes32 internal planP;
    bytes32 internal planQ;
    Treasury internal treasuryA;

    /// @dev What the world looks like when every test starts (all of it committed by forge before the test runs).
    ///
    ///   Plan A, 304 items: 0 and 1 for sale at 4.00, 2 free, 3 free to backers, 4 to 303 for sale at 4.00. Passes 20, 40,
    ///   80; subscription 8.00; a payout address proposed and waiting. alice owns item 0, bob holds the "so far" pass, dave
    ///   subscribes (his renewal window is open), gus was given two months, carol backs the plan and is checked in.
    ///   The owner has proposed a split of 7%, a platform sink (applied), a key sink (waiting) and offered the key to
    ///   `newOwner`. Everything happens at T0 and the clock then moves to T0 + 28 days.
    function setUp() public {
        vm.warp(T0);
        usd = new PlayDollar(address(this));
        launcher = new Launcher(
            admin,
            Launcher.Platform({
                quote: IERC20(address(usd)), platform: makeAddr("platform"), feeBps: 200, unit: UNIT, agentUsd: 25e6
            }),
            new Parts()
        );
        access = new PlanAccess(ILauncherPlans(address(launcher)), MONTH);
        sales = _newSales();
        // An empty call costs under 5,000 gas inside a test and more than 21,000 as a transaction of its own.
        GasProbe probe = new GasProbe();
        uint256 g = gasleft();
        probe.ping();
        isolated = g - gasleft() > 15_000;
        untouched = _newSales();
        paused = _newSales();
        operated = _newSales();
        vm.prank(salesOwner);
        paused.pause();
        address[8] memory who = [alice, bob, carol, dave, eve, frank, gus, ivy];
        for (uint256 i; i < who.length; ++i) {
            usd.mint(who[i], 100_000 * D);
            vm.startPrank(who[i]);
            usd.approve(address(sales), NO_LIMIT);
            usd.approve(address(untouched), NO_LIMIT);
            vm.stopPrank();
        }
        Treasury t;
        (planA, t) = _launch(founderA, "plan-a");
        treasuryA = t;
        Treasury tb;
        Treasury tc;
        (planB, tb) = _launch(founderB, "plan-b");
        (planC, tc) = _launch(founderC, "plan-c");
        (planN,) = _launch(founderN, "plan-n");
        (planP,) = _launch(founderP, "plan-p");
        (planQ,) = _launch(founderQ, "plan-q");

        // the untouched contract has one post up and has never sold anything: no dollars held, no bucket written
        vm.prank(founderN);
        untouched.publishItem(planN, 0, uint64(4 * D), 0, _lock(planN, 0), _list(planN, 0));
        _stock(planA, founderA);
        vm.startPrank(founderA);
        sales.publishItem(planA, 2, 0, FREE, _lock(planA, 2), _list(planA, 2));
        sales.publishItem(planA, 3, uint64(4 * D), BACKERS, _lock(planA, 3), _list(planA, 3));
        AccessSales.ItemIn[] memory batch = new AccessSales.ItemIn[](50);
        for (uint256 i; i < batch.length; ++i) {
            batch[i] = _itemIn(uint64(4 * D), 0);
        }
        for (uint32 first = 4; first < 304; first += 50) {
            sales.publishItems(planA, first, batch);
        }
        sales.proposePayout(planA, payoutTo);
        vm.stopPrank();
        _stock(planP, founderP);
        _stock(planQ, founderQ);
        vm.prank(founderQ);
        sales.proposePayout(planQ, payoutTo);
        _stock(planB, founderB);
        _stock(planC, founderC);
        _pair(planB, tb, founderB, gina);
        _pair(planC, tc, founderC, hank);

        // history on plan A and the one sale on plan Q
        usd.mint(carol, 10 * D);
        vm.startPrank(carol);
        usd.approve(address(t), 10 * D);
        t.join(10 * D, 0, carol);
        vm.stopPrank();
        access.checkIn(planA, _one(carol));
        vm.prank(alice);
        sales.buyItem(planA, 0, alice, NO_LIMIT, 10_000);
        vm.prank(bob);
        sales.buyPass(planA, AccessSales.Scope.SoFar, bob, NO_LIMIT, 10_000);
        vm.prank(dave);
        sales.subscribe(planA, 8 * D, 10_000);
        vm.prank(alice);
        sales.giftMonths(planA, gus, 2, NO_LIMIT, 10_000);
        vm.prank(alice);
        sales.buyItem(planQ, 0, alice, NO_LIMIT, 10_000);

        // a Pair signer queues a price cut on plan B (due in 14 days)
        vm.prank(gina);
        sales.setItem(planB, 0, MIN, 0);

        // the owner's notices, all started at T0
        vm.startPrank(salesOwner);
        sales.proposeSplit(AccessSales.Split(700, 0, 0));
        sales.proposeSink(AccessSales.Bucket.Platform, platformSink);
        sales.proposeSink(AccessSales.Bucket.Key, address(access)); // any contract will do for a key sink
        sales.transferOwner(newOwner);
        vm.stopPrank();

        _setUpOperators();

        // 28 days on: dave's renewal window (from day 27) is open, every notice has run out
        _advanceTo(T0 + 28 days);
        vm.prank(salesOwner);
        sales.applySink(AccessSales.Bucket.Platform);
        vm.prank(founderQ);
        sales.applyPayout(planQ);
        _applyOperators();
    }

    /// @dev At T0: a list of four operators (queued), the slice of 2% and the list proposed on `sales` (they wait there) and on
    /// `operated`, and fourteen subscribers on `operated`.
    function _setUpOperators() internal {
        opSet = new OperatorSet(salesOwner);
        ops = [makeAddr("opA"), makeAddr("opB"), makeAddr("opC"), makeAddr("opD")];
        vm.startPrank(salesOwner);
        for (uint256 i; i < ops.length; ++i) {
            opSet.queue(ops[i], true);
        }
        sales.proposeCarve(200, 0);
        sales.proposeOperators(address(opSet));
        operated.proposeCarve(200, 0);
        operated.proposeOperators(address(opSet));
        vm.stopPrank();
        vm.prank(founderA);
        operated.setSubscription(planA, uint64(8 * D));
        for (uint256 i; i < os.length + 2; ++i) {
            address who = makeAddr(string.concat("os", vm.toString(i)));
            if (i < os.length) os[i] = who;
            else if (i == os.length) slotSub = who;
            else slotSub2 = who;
            usd.mint(who, 100_000 * D);
            vm.startPrank(who);
            usd.approve(address(operated), NO_LIMIT);
            operated.subscribe(planA, 8 * D, 10_000);
            vm.stopPrank();
        }
    }

    /// @dev At day 28: the notices have run out; apply the list, its members and the slice on `operated`, look up who goes
    /// first for two subscribers on day 27 (the clock goes back for the look and forward again), and let `opB` earn once.
    function _applyOperators() internal {
        vm.startPrank(salesOwner);
        for (uint256 i; i < ops.length; ++i) {
            opSet.applyChange(ops[i]);
        }
        operated.applyCarve();
        operated.applyOperators();
        vm.stopPrank();
        vm.warp(T0 + 27 days);
        (slotOp,) = operated.operatorFor(planA, slotSub);
        (slotOp2,) = operated.operatorFor(planA, slotSub2);
        vm.warp(T0 + 28 days);
        batchCaller = slotOp2 == ops[2] ? ops[3] : ops[2]; // an operator whose turn it is not for `slotSub2`
        vm.prank(ops[1]);
        operated.renew(planA, os[0]); // takeover on day 28: opB earns
    }

    // ================================================== helpers ========================================================

    function _newSales() internal returns (AccessSales) {
        return new AccessSales(
            ILauncherPlans(address(launcher)),
            access,
            salesOwner,
            AccessSales.Split(500, 0, 0),
            AccessSales.Sinks(address(0), address(0), address(0))
        );
    }

    function _launch(address who, bytes32 id) internal returns (bytes32 key, Treasury t) {
        bytes32 h = launcher.settingsHash();
        vm.prank(who);
        (,, address tr,) =
            launcher.launch(id, "Plan", "PLN", Launcher.Terms({ratePpm: 1000, teamPool: 10_000_000e18}), h);
        return (launcher.keyOf(who, id), Treasury(tr));
    }

    /// @dev Items 0 and 1 for sale at 4.00, the three passes, a monthly price: what plans P, Q, B, C and A start with.
    function _stock(bytes32 plan, address runner) internal {
        vm.startPrank(runner);
        sales.publishItem(plan, 0, uint64(4 * D), 0, _lock(plan, 0), _list(plan, 0));
        sales.publishItem(plan, 1, uint64(4 * D), 0, _lock(plan, 1), _list(plan, 1));
        sales.setPassPrices(plan, uint64(20 * D), uint64(40 * D), uint64(80 * D));
        sales.setSubscription(plan, uint64(8 * D));
        vm.stopPrank();
    }

    function _pair(bytes32 key, Treasury t, address first, address second) internal returns (address pair) {
        address predicted = launcher.pairAddress(key, first, second);
        vm.prank(first);
        t.handOver(predicted, false);
        vm.prank(second);
        pair = launcher.makePair(key, first);
    }

    function _one(address a) internal pure returns (address[] memory u) {
        u = new address[](1);
        u[0] = a;
    }

    /// @dev Move the clock on a week at a time, the runner of plan A checking in each time as a live plan does.
    function _advanceTo(uint256 target) internal {
        uint256 now_ = block.timestamp;
        while (now_ < target) {
            now_ = now_ + UNIT > target ? target : now_ + UNIT;
            vm.warp(now_);
            vm.prank(founderA);
            treasuryA.checkIn(bytes32(0));
        }
    }

    function _itemId(bytes32 plan, uint32 n) internal pure returns (bytes memory) {
        return abi.encodePacked(plan, ITEM_BIT | n);
    }

    function _periodId(bytes32 plan, uint32 p) internal pure returns (bytes memory) {
        return abi.encodePacked(plan, p);
    }

    /// @dev Log what a call cost and fail when it costs more than its pin plus the headroom. Skips the test when forge runs
    /// in isolation mode, where the cost includes a transaction's own 21,000 and calldata and no pin can hold.
    function _pin(string memory what, uint256 used, uint256 measured) internal {
        emit log_named_uint(what, used);
        if (isolated) {
            vm.skip(true, "gas pins need the default (non-isolated) mode: run without --isolate or --gas-report");
        }
        assertGt(measured, 0, "no number recorded for this pin");
        assertLe(used, measured + measured * HEADROOM_PCT / 100, string.concat("heavier than its pin: ", what));
    }

    // ================================================== deployment =====================================================

    function test_gas_deployingTheContract() public {
        uint256 g = gasleft();
        AccessSales fresh = _newSales();
        uint256 used = g - gasleft();
        _pin("deploy AccessSales", used, 7_736_981);
        emit log_named_uint("code size (bytes, limit 24576)", address(fresh).code.length);
    }

    // ================================================== the seller =====================================================

    function test_gas_publishItem_firstOnAPlan() public {
        vm.prank(founderN);
        uint256 g = gasleft();
        sales.publishItem(planN, 0, 4 * uint64(D), 0, _lock(planN, 0), _list(planN, 0));
        _pin("publishItem, first on a plan", g - gasleft(), 136_291);
    }

    function test_gas_publishItem_next() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.publishItem(planA, 304, 4 * uint64(D), 0, _lock(planA, 304), _list(planA, 304));
        _pin("publishItem, next on a plan", g - gasleft(), 119_130);
    }

    function test_gas_publishItems_ten() public {
        AccessSales.ItemIn[] memory ten = new AccessSales.ItemIn[](10);
        for (uint256 i; i < ten.length; ++i) {
            ten[i] = _itemIn(uint64(4 * D), 0);
        }
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.publishItems(planA, 304, ten);
        _pin("publishItems, ten", g - gasleft(), 780_153);
    }

    function test_gas_setItem() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setItem(planA, 1, 5 * uint64(D), 0);
        _pin("setItem, by the runner", g - gasleft(), 50_164);
    }

    function test_gas_setItem_pairSignerRaisesAtOnce() public {
        vm.prank(hank);
        uint256 g = gasleft();
        sales.setItem(planC, 1, 6 * uint64(D), 0);
        _pin("setItem, a Pair signer raises a price", g - gasleft(), 65_313);
    }

    function test_gas_setItem_pairSignerQueuesACut() public {
        vm.prank(hank);
        uint256 g = gasleft();
        sales.setItem(planC, 1, MIN, 0);
        _pin("setItem, a Pair signer queues a cut", g - gasleft(), 92_118);
    }

    function test_gas_setPeriodBackersFree() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setPeriodBackersFree(planA, false);
        _pin("setPeriodBackersFree", g - gasleft(), 61_837);
    }

    function test_gas_setPassPrices() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setPassPrices(planA, 25 * uint64(D), 50 * uint64(D), 90 * uint64(D));
        _pin("setPassPrices, by the runner", g - gasleft(), 47_038);
    }

    function test_gas_setPassPrices_pairSignerQueuesACut() public {
        vm.prank(hank);
        uint256 g = gasleft();
        sales.setPassPrices(planC, 10 * uint64(D), 40 * uint64(D), 80 * uint64(D));
        _pin("setPassPrices, a Pair signer queues a cut", g - gasleft(), 112_490);
    }

    function test_gas_setSubscription_cut() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setSubscription(planA, 6 * uint64(D));
        _pin("setSubscription, a price at or below the one in force", g - gasleft(), 48_502);
    }

    function test_gas_setSubscription_rise() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setSubscription(planA, 12 * uint64(D));
        _pin("setSubscription, a rise that waits 14 days", g - gasleft(), 48_591);
    }

    function test_gas_setSubscription_pairSignerQueuesACut() public {
        vm.prank(hank);
        uint256 g = gasleft();
        sales.setSubscription(planC, 5 * uint64(D));
        _pin("setSubscription, a Pair signer queues a cut", g - gasleft(), 89_840);
    }

    function test_gas_proposePayout() public {
        vm.prank(founderP);
        uint256 g = gasleft();
        sales.proposePayout(planP, payoutTo);
        _pin("proposePayout", g - gasleft(), 115_400);
    }

    function test_gas_applyPayout() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.applyPayout(planA);
        _pin("applyPayout", g - gasleft(), 110_458);
    }

    function test_gas_cancelPending() public {
        vm.prank(gina);
        uint256 g = gasleft();
        sales.cancelPending(planB);
        _pin("cancelPending", g - gasleft(), 61_558);
    }

    function test_gas_applyQueued() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.applyQueued(planB);
        _pin("applyQueued (an item's price)", g - gasleft(), 54_911);
    }

    function test_gas_queueLock() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.queueLock(planA, 2, keccak256("re-sealed lock"));
        _pin("queueLock (nothing queued before)", g - gasleft(), 91_493);
    }

    function test_gas_applyLock() public {
        vm.prank(founderA);
        sales.queueLock(planA, 2, keccak256("re-sealed lock"));
        vm.warp(block.timestamp + 14 days);
        vm.prank(eve);
        uint256 g = gasleft();
        sales.applyLock(planA, 2);
        _pin("applyLock", g - gasleft(), 19_938);
    }

    function test_gas_cancelLock() public {
        vm.prank(founderA);
        sales.queueLock(planA, 2, keccak256("re-sealed lock"));
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.cancelLock(planA, 2);
        _pin("cancelLock", g - gasleft(), 12_915);
    }

    // ================================================== the owner ======================================================

    function test_gas_proposeSplit() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.proposeSplit(AccessSales.Split(600, 0, 0));
        _pin("proposeSplit (replacing one that waits)", g - gasleft(), 20_439);
    }

    function test_gas_proposeSplit_first() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        untouched.proposeSplit(AccessSales.Split(600, 0, 0));
        _pin("proposeSplit, the first", g - gasleft(), 37_539);
    }

    function test_gas_applySplit() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.applySplit();
        _pin("applySplit", g - gasleft(), 23_634);
    }

    function test_gas_proposeSink() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.proposeSink(AccessSales.Bucket.Storage, address(access));
        _pin("proposeSink, the first for a bucket", g - gasleft(), 40_002);
    }

    function test_gas_applySink() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.applySink(AccessSales.Bucket.Key);
        _pin("applySink", g - gasleft(), 43_155);
    }

    function test_gas_transferOwner_firstOffer() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        untouched.transferOwner(newOwner);
        _pin("transferOwner, the first offer", g - gasleft(), 33_765);
    }

    function test_gas_acceptOwner() public {
        vm.prank(newOwner);
        uint256 g = gasleft();
        sales.acceptOwner();
        _pin("acceptOwner", g - gasleft(), 19_193);
    }

    function test_gas_pause() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.pause();
        _pin("pause", g - gasleft(), 12_280);
    }

    function test_gas_unpause() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        paused.unpause();
        _pin("unpause", g - gasleft(), 11_612);
    }

    // ================================================== the buyer ======================================================

    function test_gas_buyItem_firstEverSaleOfAPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.buyItem(planP, 0, frank, NO_LIMIT, 10_000);
        _pin("buyItem, the first sale ever of a plan", g - gasleft(), 123_344);
    }

    /// @dev Once per deployment: the contract's own dollar balance and the platform bucket start from zero.
    function test_gas_buyItem_firstSaleAContractEverMakes() public {
        vm.prank(frank);
        uint256 g = gasleft();
        untouched.buyItem(planN, 0, frank, NO_LIMIT, 10_000);
        _pin("buyItem, the first sale a deployed contract ever makes", g - gasleft(), 157_544);
    }

    function test_gas_buyItem_newBuyerOnABusyPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.buyItem(planA, 1, frank, NO_LIMIT, 10_000);
        _pin("buyItem, a new buyer on a plan that has sold", g - gasleft(), 106_206);
    }

    function test_gas_buyItem_laterInTheSameWord() public {
        vm.prank(alice);
        uint256 g = gasleft();
        sales.buyItem(planA, 1, alice, NO_LIMIT, 10_000);
        _pin("buyItem, a later one in the same 256-item word", g - gasleft(), 89_106);
    }

    function test_gas_buyItem_aGift() public {
        vm.prank(ivy);
        uint256 g = gasleft();
        sales.buyItem(planA, 1, frank, NO_LIMIT, 10_000);
        _pin("buyItem, as a gift to someone new", g - gasleft(), 108_206);
    }

    function test_gas_buyPass_firstEverSaleOfAPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.buyPass(planP, AccessSales.Scope.SoFar, frank, NO_LIMIT, 10_000);
        _pin("buyPass, the first sale ever of a plan", g - gasleft(), 125_369);
    }

    function test_gas_buyPass_newBuyerOnABusyPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.buyPass(planA, AccessSales.Scope.SoFar, frank, NO_LIMIT, 10_000);
        _pin("buyPass, a new buyer on a plan that has sold", g - gasleft(), 108_269);
    }

    function test_gas_buyPass_anotherScopeForAHolder() public {
        vm.prank(bob);
        uint256 g = gasleft();
        sales.buyPass(planA, AccessSales.Scope.Forever, bob, NO_LIMIT, 10_000);
        _pin("buyPass, a second pass for a holder", g - gasleft(), 86_439);
    }

    function test_gas_subscribe_firstEverSaleOfAPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.subscribe(planP, 8 * D, 10_000);
        _pin("subscribe, the first sale ever of a plan", g - gasleft(), 119_488);
    }

    function test_gas_subscribe_newSubscriberOnABusyPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.subscribe(planA, 8 * D, 10_000);
        _pin("subscribe, a new subscriber on a plan that has sold", g - gasleft(), 102_388);
    }

    function test_gas_subscribe_aSubscriberPaysAnotherMonth() public {
        vm.prank(dave);
        uint256 g = gasleft();
        sales.subscribe(planA, 8 * D, 10_000);
        _pin("subscribe, a month more for a subscriber", g - gasleft(), 85_275);
    }

    function test_gas_renew() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.renew(planA, dave);
        _pin("renew, no list of operators", g - gasleft(), 66_578);
    }

    function _items(uint256 from, uint256 to) internal view returns (AccessSales.RenewItem[] memory items) {
        items = new AccessSales.RenewItem[](to - from);
        for (uint256 i = from; i < to; ++i) {
            items[i - from] = AccessSales.RenewItem(planA, os[i]);
        }
    }

    function test_gas_renew_operatorInItsSlot_firstEarning() public {
        vm.warp(T0 + 27 days); // the slot of the subscribers who paid at T0
        address op = slotOp;
        address sub = slotSub;
        assertEq(operated.earnedOf(op), 0, "it has not earned yet: this is its first earning");
        vm.prank(op);
        uint256 g = gasleft();
        operated.renew(planA, sub);
        _pin("renew, the operator whose turn it is, first earning", g - gasleft(), 94_209);
        assertEq(operated.earnedOf(op), OPERATOR_SLICE, "the path the pin prices happened: the operator was credited");
        assertEq(operated.renewalsOf(planA, sub), 1, "and the subscription renewed");
    }

    function test_gas_renew_operatorInTheTakeover_firstEarning() public {
        address op = ops[2];
        address sub = os[1];
        assertEq(operated.earnedOf(op), 0, "it has not earned yet: this is its first earning");
        vm.prank(op);
        uint256 g = gasleft();
        operated.renew(planA, sub);
        _pin("renew, takeover by an operator, first earning", g - gasleft(), 105_189);
        assertEq(operated.earnedOf(op), OPERATOR_SLICE, "the path the pin prices happened: the operator was credited");
        assertEq(operated.renewalsOf(planA, sub), 1, "and the subscription renewed");
    }

    function test_gas_renew_operatorInTheTakeover_laterEarning() public {
        address op = ops[1];
        address sub = os[1];
        uint256 before = operated.earnedOf(op);
        assertEq(before, OPERATOR_SLICE, "it has earned once: this is a later earning");
        vm.prank(op);
        uint256 g = gasleft();
        operated.renew(planA, sub);
        _pin("renew, takeover by an operator, a later earning", g - gasleft(), 105_189);
        assertEq(operated.earnedOf(op), before + OPERATOR_SLICE, "the operator was credited again");
        assertEq(operated.renewalsOf(planA, sub), 1, "and the subscription renewed");
    }

    function test_gas_renew_takeoverByANonOperator() public {
        address sub = os[1];
        vm.prank(eve);
        uint256 g = gasleft();
        operated.renew(planA, sub);
        _pin("renew, takeover by a non-operator (nobody earns)", g - gasleft(), 102_049);
        assertEq(operated.earnedOf(eve), 0, "nobody was credited");
        assertEq(operated.renewalsOf(planA, sub), 1, "and the subscription renewed");
    }

    function test_gas_renewMany_one() public {
        AccessSales.RenewItem[] memory items = _items(1, 2);
        address caller = batchCaller;
        uint256 before = operated.earnedOf(caller);
        vm.prank(caller);
        uint256 g = gasleft();
        uint8[] memory results = operated.renewMany(items);
        _pin("renewMany, one item", g - gasleft(), 104_599);
        assertEq(results.length, 1);
        assertEq(results[0], 0, "the item renewed (code 0)");
        assertEq(operated.earnedOf(caller), before + OPERATOR_SLICE, "and the caller, an operator, was credited");
    }

    function test_gas_renewMany_tenWithOneReserved() public {
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](10);
        for (uint256 i; i < 9; ++i) {
            items[i] = AccessSales.RenewItem(planA, os[i + 1]);
        }
        items[9] = AccessSales.RenewItem(planA, slotSub2); // on day 27 every item is in its slot: the caller's own turns go through
        address caller = batchCaller;
        vm.warp(T0 + 27 days);
        vm.prank(caller);
        uint256 g = gasleft();
        uint8[] memory results = operated.renewMany(items);
        _pin("renewMany, ten items, one of them in a reserved slot", g - gasleft(), 250_522);
        assertEq(results[9], 11, "the reserved item was refused");
    }

    function test_gas_claimEarned() public {
        address op = ops[1];
        vm.prank(eve);
        uint256 g = gasleft();
        operated.claimEarned(op);
        _pin("claimEarned", g - gasleft(), 48_799);
    }

    function test_gas_proposeCarve_replacingOneThatWaits() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.proposeCarve(300, 0);
        _pin("proposeCarve (replacing one that waits)", g - gasleft(), 20_067);
    }

    function test_gas_proposeCarve_first() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        untouched.proposeCarve(100, 0);
        _pin("proposeCarve, the first", g - gasleft(), 37_167);
    }

    function test_gas_applyCarve() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.applyCarve();
        _pin("applyCarve", g - gasleft(), 17_153);
    }

    function test_gas_proposeOperators_replacingOneThatWaits() public {
        address list = address(opSet);
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.proposeOperators(list);
        _pin("proposeOperators (replacing one that waits)", g - gasleft(), 17_478);
    }

    function test_gas_proposeOperators_first() public {
        address list = address(opSet);
        vm.prank(salesOwner);
        uint256 g = gasleft();
        untouched.proposeOperators(list);
        _pin("proposeOperators, the first", g - gasleft(), 34_578);
    }

    function test_gas_applyOperators() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.applyOperators();
        _pin("applyOperators", g - gasleft(), 39_415);
    }

    function test_gas_giftMonths_toSomeoneNew() public {
        vm.prank(ivy);
        uint256 g = gasleft();
        sales.giftMonths(planA, eve, 3, NO_LIMIT, 10_000);
        _pin("giftMonths, to someone new", g - gasleft(), 106_855);
    }

    function test_gas_resume() public {
        vm.prank(gus);
        uint256 g = gasleft();
        sales.resume(planA, uint64(8 * D));
        _pin("resume", g - gasleft(), 18_369);
    }

    function test_gas_setMaxPrice() public {
        vm.prank(dave);
        uint256 g = gasleft();
        sales.setMaxPrice(planA, uint64(10 * D));
        _pin("setMaxPrice", g - gasleft(), 16_540);
    }

    function test_gas_cancel() public {
        vm.prank(dave);
        uint256 g = gasleft();
        sales.cancel(planA);
        _pin("cancel", g - gasleft(), 16_764);
    }

    // ================================================== anyone: money out ==============================================

    function test_gas_claim_intoThePot() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.claim(planA);
        _pin("claim, into the project's pot", g - gasleft(), 212_608);
    }

    function test_gas_claim_toTheAddressTheRunnerChose() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.claim(planQ);
        _pin("claim, to the runner's address", g - gasleft(), 92_564);
    }

    function test_gas_sweep() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.sweep(AccessSales.Bucket.Platform);
        _pin("sweep", g - gasleft(), 51_291);
    }

    // ================================================== reads: the rule ================================================

    function test_gas_hasAccess_freeItem() public {
        bytes memory id = _itemId(planA, 2);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(eve, id));
        _pin("hasAccess, a free item", g - gasleft(), 39_039);
    }

    function test_gas_hasAccess_boughtItem() public {
        bytes memory id = _itemId(planA, 0);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(alice, id));
        _pin("hasAccess, a bought item", g - gasleft(), 41_423);
    }

    function test_gas_hasAccess_itemViaPass() public {
        bytes memory id = _itemId(planA, 1);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(bob, id));
        _pin("hasAccess, an item through a pass", g - gasleft(), 44_176);
    }

    function test_gas_hasAccess_itemViaSubscription() public {
        bytes memory id = _itemId(planA, 1);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(dave, id));
        _pin("hasAccess, an item through a subscription", g - gasleft(), 46_447);
    }

    function test_gas_hasAccess_itemViaBacking() public {
        bytes memory id = _itemId(planA, 3);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(carol, id));
        _pin("hasAccess, an item through backing", g - gasleft(), 56_789);
    }

    function test_gas_hasAccess_itemForTheSeller() public {
        bytes memory id = _itemId(planA, 1);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(founderA, id));
        _pin("hasAccess, an item for the plan's runner", g - gasleft(), 50_488);
    }

    function test_gas_hasAccess_itemRefused() public {
        bytes memory id = _itemId(planA, 1);
        uint256 g = gasleft();
        assertFalse(sales.hasAccess(eve, id));
        _pin("hasAccess, an item for a stranger (every row asked)", g - gasleft(), 54_124);
    }

    function test_gas_hasAccess_itemFlaggedForBackersRefused() public {
        bytes memory id = _itemId(planA, 3);
        uint256 g = gasleft();
        assertFalse(sales.hasAccess(eve, id));
        _pin("hasAccess, a backers item for a stranger (PlanAccess asked too)", g - gasleft(), 75_098);
    }

    function test_gas_hasAccess_periodViaBacking() public {
        bytes memory id = _periodId(planA, 0);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(carol, id));
        _pin("hasAccess, a period through backing", g - gasleft(), 52_142);
    }

    function test_gas_hasAccess_periodRefused() public {
        bytes memory id = _periodId(planA, 0);
        uint256 g = gasleft();
        assertFalse(sales.hasAccess(eve, id));
        _pin("hasAccess, a period for a stranger (every row asked)", g - gasleft(), 70_452);
    }

    function test_gas_renewable() public {
        uint256 g = gasleft();
        (bool ok,) = sales.renewable(planA, dave);
        assertTrue(ok);
        _pin("renewable", g - gasleft(), 30_123);
    }

    // ================================================== the list =======================================================

    /// @dev Every function that changes state has a pin above, and every name here is in the interface. A new function
    /// fails this test until a person measures it, writes its test and adds its name; a removed one fails it until the
    /// name goes. (`constructor` is `test_gas_deployingTheContract`.)
    function test_everyFunctionThatChangesStateHasAPin() public view {
        (, string[] memory changes) = _functionNames(vm.readFile("out/AccessSales.sol/AccessSales.json"));
        string[38] memory pinned = [
            "publishItem",
            "publishItems",
            "setItem",
            "setPeriodBackersFree",
            "setPassPrices",
            "setSubscription",
            "proposePayout",
            "applyPayout",
            "cancelPending",
            "applyQueued",
            "proposeSplit",
            "applySplit",
            "proposeSink",
            "applySink",
            "transferOwner",
            "acceptOwner",
            "pause",
            "unpause",
            "buyItem",
            "buyPass",
            "subscribe",
            "renew",
            "giftMonths",
            "resume",
            "setMaxPrice",
            "cancel",
            "claim",
            "sweep",
            "renewMany",
            "claimEarned",
            "proposeCarve",
            "applyCarve",
            "proposeOperators",
            "applyOperators",
            "queueLock",
            "applyLock",
            "cancelLock",
            "buyFor" // pinned in AccessOrdersGas.t.sol (it can only be called by the orders contract)
        ];
        assertGt(changes.length, 20, "the whole interface was read");
        for (uint256 i; i < changes.length; ++i) {
            bool known;
            for (uint256 j; j < pinned.length; ++j) {
                if (keccak256(bytes(changes[i])) == keccak256(bytes(pinned[j]))) known = true;
            }
            assertTrue(known, string.concat("a state-changing function with no gas pin: ", changes[i]));
        }
        for (uint256 j; j < pinned.length; ++j) {
            assertTrue(_has(changes, pinned[j]), string.concat("pinned but not in the ABI: ", pinned[j]));
        }
    }
}
