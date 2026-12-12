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
import {AccessSalesAbiReader} from "./AccessSalesAbiReader.sol";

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
    /// @dev True when forge runs each call as a transaction of its own: the numbers are then not comparable to the pins, and
    /// `_pin` skips the test.
    bool internal isolated;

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
        untouched.publishItem(planN, 0, uint64(4 * D), 0);
        _stock(planA, founderA);
        vm.startPrank(founderA);
        sales.publishItem(planA, 2, 0, FREE);
        sales.publishItem(planA, 3, uint64(4 * D), BACKERS);
        AccessSales.ItemIn[] memory batch = new AccessSales.ItemIn[](50);
        for (uint256 i; i < batch.length; ++i) {
            batch[i] = AccessSales.ItemIn(uint64(4 * D), 0);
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

        // 28 days on: dave's renewal window (from day 27) is open, every notice has run out
        _advanceTo(T0 + 28 days);
        vm.prank(salesOwner);
        sales.applySink(AccessSales.Bucket.Platform);
        vm.prank(founderQ);
        sales.applyPayout(planQ);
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
        sales.publishItem(plan, 0, uint64(4 * D), 0);
        sales.publishItem(plan, 1, uint64(4 * D), 0);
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
        _pin("deploy AccessSales", used, 4_864_966);
        emit log_named_uint("code size (bytes, limit 24576)", address(fresh).code.length);
    }

    // ================================================== the seller =====================================================

    function test_gas_publishItem_firstOnAPlan() public {
        vm.prank(founderN);
        uint256 g = gasleft();
        sales.publishItem(planN, 0, 4 * uint64(D), 0);
        _pin("publishItem, first on a plan", g - gasleft(), 88_889);
    }

    function test_gas_publishItem_next() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.publishItem(planA, 304, 4 * uint64(D), 0);
        _pin("publishItem, next on a plan", g - gasleft(), 71_789);
    }

    function test_gas_publishItems_ten() public {
        AccessSales.ItemIn[] memory ten = new AccessSales.ItemIn[](10);
        for (uint256 i; i < ten.length; ++i) {
            ten[i] = AccessSales.ItemIn(uint64(4 * D), 0);
        }
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.publishItems(planA, 304, ten);
        _pin("publishItems, ten", g - gasleft(), 310_346);
    }

    function test_gas_setItem() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setItem(planA, 1, 5 * uint64(D), 0);
        _pin("setItem, by the runner", g - gasleft(), 49_790);
    }

    function test_gas_setItem_pairSignerRaisesAtOnce() public {
        vm.prank(hank);
        uint256 g = gasleft();
        sales.setItem(planC, 1, 6 * uint64(D), 0);
        _pin("setItem, a Pair signer raises a price", g - gasleft(), 64_939);
    }

    function test_gas_setItem_pairSignerQueuesACut() public {
        vm.prank(hank);
        uint256 g = gasleft();
        sales.setItem(planC, 1, MIN, 0);
        _pin("setItem, a Pair signer queues a cut", g - gasleft(), 91_744);
    }

    function test_gas_setPeriodBackersFree() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setPeriodBackersFree(planA, false);
        _pin("setPeriodBackersFree", g - gasleft(), 61_661);
    }

    function test_gas_setPassPrices() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setPassPrices(planA, 25 * uint64(D), 50 * uint64(D), 90 * uint64(D));
        _pin("setPassPrices, by the runner", g - gasleft(), 46_840);
    }

    function test_gas_setPassPrices_pairSignerQueuesACut() public {
        vm.prank(hank);
        uint256 g = gasleft();
        sales.setPassPrices(planC, 10 * uint64(D), 40 * uint64(D), 80 * uint64(D));
        _pin("setPassPrices, a Pair signer queues a cut", g - gasleft(), 112_292);
    }

    function test_gas_setSubscription_cut() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setSubscription(planA, 6 * uint64(D));
        _pin("setSubscription, a price at or below the one in force", g - gasleft(), 48_150);
    }

    function test_gas_setSubscription_rise() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.setSubscription(planA, 12 * uint64(D));
        _pin("setSubscription, a rise that waits 14 days", g - gasleft(), 48_239);
    }

    function test_gas_setSubscription_pairSignerQueuesACut() public {
        vm.prank(hank);
        uint256 g = gasleft();
        sales.setSubscription(planC, 5 * uint64(D));
        _pin("setSubscription, a Pair signer queues a cut", g - gasleft(), 89_488);
    }

    function test_gas_proposePayout() public {
        vm.prank(founderP);
        uint256 g = gasleft();
        sales.proposePayout(planP, payoutTo);
        _pin("proposePayout", g - gasleft(), 115_378);
    }

    function test_gas_applyPayout() public {
        vm.prank(founderA);
        uint256 g = gasleft();
        sales.applyPayout(planA);
        _pin("applyPayout", g - gasleft(), 110_128);
    }

    function test_gas_cancelPending() public {
        vm.prank(gina);
        uint256 g = gasleft();
        sales.cancelPending(planB);
        _pin("cancelPending", g - gasleft(), 61_360);
    }

    function test_gas_applyQueued() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.applyQueued(planB);
        _pin("applyQueued (an item's price)", g - gasleft(), 54_581);
    }

    // ================================================== the owner ======================================================

    function test_gas_proposeSplit() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.proposeSplit(AccessSales.Split(600, 0, 0));
        _pin("proposeSplit (replacing one that waits)", g - gasleft(), 17_700);
    }

    function test_gas_proposeSplit_first() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        untouched.proposeSplit(AccessSales.Split(600, 0, 0));
        _pin("proposeSplit, the first", g - gasleft(), 34_800);
    }

    function test_gas_applySplit() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.applySplit();
        _pin("applySplit", g - gasleft(), 20_983);
    }

    function test_gas_proposeSink() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.proposeSink(AccessSales.Bucket.Storage, address(access));
        _pin("proposeSink, the first for a bucket", g - gasleft(), 39_848);
    }

    function test_gas_applySink() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.applySink(AccessSales.Bucket.Key);
        _pin("applySink", g - gasleft(), 42_957);
    }

    function test_gas_transferOwner_firstOffer() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        untouched.transferOwner(newOwner);
        _pin("transferOwner, the first offer", g - gasleft(), 33_582);
    }

    function test_gas_acceptOwner() public {
        vm.prank(newOwner);
        uint256 g = gasleft();
        sales.acceptOwner();
        _pin("acceptOwner", g - gasleft(), 18_819);
    }

    function test_gas_pause() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        sales.pause();
        _pin("pause", g - gasleft(), 12_082);
    }

    function test_gas_unpause() public {
        vm.prank(salesOwner);
        uint256 g = gasleft();
        paused.unpause();
        _pin("unpause", g - gasleft(), 11_502);
    }

    // ================================================== the buyer ======================================================

    function test_gas_buyItem_firstEverSaleOfAPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.buyItem(planP, 0, frank, NO_LIMIT, 10_000);
        _pin("buyItem, the first sale ever of a plan", g - gasleft(), 123_277);
    }

    /// @dev Once per deployment: the contract's own dollar balance and the platform bucket start from zero.
    function test_gas_buyItem_firstSaleAContractEverMakes() public {
        vm.prank(frank);
        uint256 g = gasleft();
        untouched.buyItem(planN, 0, frank, NO_LIMIT, 10_000);
        _pin("buyItem, the first sale a deployed contract ever makes", g - gasleft(), 157_477);
    }

    function test_gas_buyItem_newBuyerOnABusyPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.buyItem(planA, 1, frank, NO_LIMIT, 10_000);
        _pin("buyItem, a new buyer on a plan that has sold", g - gasleft(), 106_139);
    }

    function test_gas_buyItem_laterInTheSameWord() public {
        vm.prank(alice);
        uint256 g = gasleft();
        sales.buyItem(planA, 1, alice, NO_LIMIT, 10_000);
        _pin("buyItem, a later one in the same 256-item word", g - gasleft(), 89_039);
    }

    function test_gas_buyItem_aGift() public {
        vm.prank(ivy);
        uint256 g = gasleft();
        sales.buyItem(planA, 1, frank, NO_LIMIT, 10_000);
        _pin("buyItem, as a gift to someone new", g - gasleft(), 108_139);
    }

    function test_gas_buyPass_firstEverSaleOfAPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.buyPass(planP, AccessSales.Scope.SoFar, frank, NO_LIMIT, 10_000);
        _pin("buyPass, the first sale ever of a plan", g - gasleft(), 125_104);
    }

    function test_gas_buyPass_newBuyerOnABusyPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.buyPass(planA, AccessSales.Scope.SoFar, frank, NO_LIMIT, 10_000);
        _pin("buyPass, a new buyer on a plan that has sold", g - gasleft(), 108_004);
    }

    function test_gas_buyPass_anotherScopeForAHolder() public {
        vm.prank(bob);
        uint256 g = gasleft();
        sales.buyPass(planA, AccessSales.Scope.Forever, bob, NO_LIMIT, 10_000);
        _pin("buyPass, a second pass for a holder", g - gasleft(), 86_174);
    }

    function test_gas_subscribe_firstEverSaleOfAPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.subscribe(planP, 8 * D, 10_000);
        _pin("subscribe, the first sale ever of a plan", g - gasleft(), 119_006);
    }

    function test_gas_subscribe_newSubscriberOnABusyPlan() public {
        vm.prank(frank);
        uint256 g = gasleft();
        sales.subscribe(planA, 8 * D, 10_000);
        _pin("subscribe, a new subscriber on a plan that has sold", g - gasleft(), 101_906);
    }

    function test_gas_subscribe_aSubscriberPaysAnotherMonth() public {
        vm.prank(dave);
        uint256 g = gasleft();
        sales.subscribe(planA, 8 * D, 10_000);
        _pin("subscribe, a month more for a subscriber", g - gasleft(), 84_793);
    }

    function test_gas_renew() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.renew(planA, dave);
        _pin("renew", g - gasleft(), 62_355);
    }

    function test_gas_giftMonths_toSomeoneNew() public {
        vm.prank(ivy);
        uint256 g = gasleft();
        sales.giftMonths(planA, eve, 3, NO_LIMIT, 10_000);
        _pin("giftMonths, to someone new", g - gasleft(), 106_052);
    }

    function test_gas_resume() public {
        vm.prank(gus);
        uint256 g = gasleft();
        sales.resume(planA, uint64(8 * D));
        _pin("resume", g - gasleft(), 17_749);
    }

    function test_gas_setMaxPrice() public {
        vm.prank(dave);
        uint256 g = gasleft();
        sales.setMaxPrice(planA, uint64(10 * D));
        _pin("setMaxPrice", g - gasleft(), 16_298);
    }

    function test_gas_cancel() public {
        vm.prank(dave);
        uint256 g = gasleft();
        sales.cancel(planA);
        _pin("cancel", g - gasleft(), 16_434);
    }

    // ================================================== anyone: money out ==============================================

    function test_gas_claim_intoThePot() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.claim(planA);
        _pin("claim, into the project's pot", g - gasleft(), 212_288);
    }

    function test_gas_claim_toTheAddressTheRunnerChose() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.claim(planQ);
        _pin("claim, to the runner's address", g - gasleft(), 92_244);
    }

    function test_gas_sweep() public {
        vm.prank(eve);
        uint256 g = gasleft();
        sales.sweep(AccessSales.Bucket.Platform);
        _pin("sweep", g - gasleft(), 51_093);
    }

    // ================================================== reads: the rule ================================================

    function test_gas_hasAccess_freeItem() public {
        bytes memory id = _itemId(planA, 2);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(eve, id));
        _pin("hasAccess, a free item", g - gasleft(), 38_863);
    }

    function test_gas_hasAccess_boughtItem() public {
        bytes memory id = _itemId(planA, 0);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(alice, id));
        _pin("hasAccess, a bought item", g - gasleft(), 41_247);
    }

    function test_gas_hasAccess_itemViaPass() public {
        bytes memory id = _itemId(planA, 1);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(bob, id));
        _pin("hasAccess, an item through a pass", g - gasleft(), 44_000);
    }

    function test_gas_hasAccess_itemViaSubscription() public {
        bytes memory id = _itemId(planA, 1);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(dave, id));
        _pin("hasAccess, an item through a subscription", g - gasleft(), 46_271);
    }

    function test_gas_hasAccess_itemViaBacking() public {
        bytes memory id = _itemId(planA, 3);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(carol, id));
        _pin("hasAccess, an item through backing", g - gasleft(), 56_613);
    }

    function test_gas_hasAccess_itemForTheSeller() public {
        bytes memory id = _itemId(planA, 1);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(founderA, id));
        _pin("hasAccess, an item for the plan's runner", g - gasleft(), 50_312);
    }

    function test_gas_hasAccess_itemRefused() public {
        bytes memory id = _itemId(planA, 1);
        uint256 g = gasleft();
        assertFalse(sales.hasAccess(eve, id));
        _pin("hasAccess, an item for a stranger (every row asked)", g - gasleft(), 53_948);
    }

    function test_gas_hasAccess_itemFlaggedForBackersRefused() public {
        bytes memory id = _itemId(planA, 3);
        uint256 g = gasleft();
        assertFalse(sales.hasAccess(eve, id));
        _pin("hasAccess, a backers item for a stranger (PlanAccess asked too)", g - gasleft(), 74_922);
    }

    function test_gas_hasAccess_periodViaBacking() public {
        bytes memory id = _periodId(planA, 0);
        uint256 g = gasleft();
        assertTrue(sales.hasAccess(carol, id));
        _pin("hasAccess, a period through backing", g - gasleft(), 51_966);
    }

    function test_gas_hasAccess_periodRefused() public {
        bytes memory id = _periodId(planA, 0);
        uint256 g = gasleft();
        assertFalse(sales.hasAccess(eve, id));
        _pin("hasAccess, a period for a stranger (every row asked)", g - gasleft(), 70_276);
    }

    function test_gas_renewable() public {
        uint256 g = gasleft();
        (bool ok,) = sales.renewable(planA, dave);
        assertTrue(ok);
        _pin("renewable", g - gasleft(), 27_287);
    }

    // ================================================== the list =======================================================

    /// @dev Every function that changes state has a pin above, and every name here is in the interface. A new function
    /// fails this test until a person measures it, writes its test and adds its name; a removed one fails it until the
    /// name goes. (`constructor` is `test_gas_deployingTheContract`.)
    function test_everyFunctionThatChangesStateHasAPin() public view {
        (, string[] memory changes) = _functionNames(vm.readFile("out/AccessSales.sol/AccessSales.json"));
        string[28] memory pinned = [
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
            "sweep"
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
