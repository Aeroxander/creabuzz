// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {Treasury} from "pot/Treasury.sol";
import {ILauncherPlans} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {AccessSalesFixture, _lock, _list} from "./AccessSalesFixture.sol";
import {EmptySink} from "./AccessSalesMoney.t.sol";

/// @notice A subscriber that is a contract. The dollar calls it back before it moves its dollars (as a hostile or exotic
/// token could), and from inside that call it tries every door a stranger can use, recording how each attempt ended.
contract SubscriberContract {
    AccessSales public sales;
    QuoteToken public usd;
    bytes32 public plan;
    bool public fired;
    bool[] public ok;
    bytes4[] public selector;

    constructor(AccessSales sales_, QuoteToken usd_, bytes32 plan_) {
        (sales, usd, plan) = (sales_, usd_, plan_);
        usd_.approve(address(sales_), type(uint256).max);
    }

    function subscribe() external {
        sales.subscribe(plan, type(uint256).max, 10_000);
    }

    /// @dev Forget the last attempts so the next call-back tries again.
    function arm() external {
        fired = false;
        delete ok;
        delete selector;
    }

    function attempts() external view returns (uint256) {
        return ok.length;
    }

    /// @dev The token calls this on a hooked payer around a transfer.
    function onQuoteTransfer(address, address, uint256, bool) external {
        go();
    }

    /// @dev Every door AccessSales lets a stranger use for a subscription, tried while it is busy.
    function go() public {
        if (fired) return;
        fired = true;
        _try(abi.encodeCall(sales.subscribe, (plan, type(uint256).max, 10_000)));
        _try(abi.encodeCall(sales.renew, (plan, address(this))));
        _try(abi.encodeCall(sales.giftMonths, (plan, address(this), 1, type(uint256).max, 10_000)));
        _try(abi.encodeCall(sales.resume, (plan, 1)));
        _try(abi.encodeCall(sales.cancel, (plan)));
        _try(abi.encodeCall(sales.setMaxPrice, (plan, 1)));
        _try(abi.encodeCall(sales.setSubscription, (plan, 1e6)));
        _try(abi.encodeCall(sales.buyItem, (plan, 0, address(this), type(uint256).max, 10_000)));
    }

    function _try(bytes memory data) private {
        (bool success, bytes memory ret) = address(sales).call(data);
        ok.push(success);
        selector.push(ret.length >= 4 ? bytes4(ret) : bytes4(0));
    }
}

/// @notice Step 5 of docs/next-version/ACCESS-AND-PAYMENTS.md: subscriptions. The 30-day month, the end of access as one
/// number that only moves forward, the renewal window to the second, the price-rise rule, `maxPrice`, cancel and resume,
/// months given as gifts, the pause that never ends a subscription, and the two rows of the access rule it adds (item row 4,
/// period row 1). Day numbers are days after `T0`, the second the plan was launched.
contract AccessSalesSubscriptionTest is AccessSalesFixture {
    uint256 internal constant DOLLAR = 1e6;
    uint64 internal constant PRICE = 8e6;
    uint256 internal constant DAY = 1 days;
    uint8 internal constant SUBSCRIPTION = 4;
    uint8 internal constant PASS_REASON = 3;
    uint8 internal constant BACKING_REASON = 5;
    uint8 internal constant SELLER_REASON = 6;

    event SubscriptionPriceSet(bytes32 indexed plan, uint64 price, uint64 pending, uint64 effectiveAt);
    event Subscribed(
        bytes32 indexed plan, address indexed subscriber, uint64 paidUntil, uint256 price, uint64 maxPrice
    );
    event Renewed(
        bytes32 indexed plan, address indexed subscriber, address indexed by, uint64 paidUntil, uint256 price
    );
    event Gifted(
        bytes32 indexed plan, address indexed to, address indexed payer, uint8 months, uint64 paidUntil, uint256 price
    );
    event Cancelled(bytes32 indexed plan, address indexed subscriber, uint64 paidUntil);
    event Resumed(bytes32 indexed plan, address indexed subscriber, uint64 maxPrice);
    event MaxPriceSet(bytes32 indexed plan, address indexed subscriber, uint64 maxPrice);

    function setUp() public override {
        super.setUp();
        _offer(PRICE);
        _rich(alice);
        _rich(bob);
        _rich(carol);
    }

    // ---- helpers

    function _day(uint256 n) internal pure returns (uint256) {
        return T0 + n * DAY;
    }

    function _offer(uint64 price) internal {
        vm.prank(founderA);
        sales.setSubscription(planA, price);
    }

    /// @dev Plenty of dollars and an allowance that never runs out.
    function _rich(address who) internal {
        usd.mint(who, 1_000_000 * DOLLAR);
        vm.prank(who);
        usd.approve(address(sales), type(uint256).max);
    }

    /// @dev Exactly `amount` dollars and an allowance of exactly `amount`.
    function _fund(address who, uint256 amount) internal {
        usd.mint(who, amount);
        vm.prank(who);
        usd.approve(address(sales), amount);
    }

    function _subscribe(address who) internal {
        _subscribeUpTo(who, PRICE);
    }

    function _subscribeUpTo(address who, uint256 maxPrice) internal {
        vm.prank(who);
        sales.subscribe(planA, maxPrice, 10_000);
    }

    function _renew(address by, address who) internal {
        vm.prank(by);
        sales.renew(planA, who);
    }

    function _gift(address payer, address to, uint8 months) internal {
        vm.prank(payer);
        sales.giftMonths(planA, to, months, type(uint256).max, 10_000);
    }

    function _cancel(address who) internal {
        vm.prank(who);
        sales.cancel(planA);
    }

    function _paidUntil(address who) internal view returns (uint64 p) {
        (p,,) = sales.subscriptionOf(planA, who);
    }

    function _maxPrice(address who) internal view returns (uint64 m) {
        (, m,) = sales.subscriptionOf(planA, who);
    }

    function _renewing(address who) internal view returns (bool r) {
        (,, r) = sales.subscriptionOf(planA, who);
    }

    function _price() internal view returns (uint64 p) {
        (p,,) = sales.effectivePrice(planA);
    }

    function _open(address who, uint32 item) internal view returns (bool) {
        return sales.hasAccess(who, sales.itemId(planA, item));
    }

    function _periodOpen(address who, uint32 period) internal view returns (bool) {
        return sales.hasAccess(who, _id(planA, period));
    }

    /// @dev `renew` must refuse with `err`, `renewable` must give `code`, and nothing may move.
    function _expectRenewRefused(address who, bytes4 err, uint8 code) internal {
        (bool ok, uint8 reason) = sales.renewable(planA, who);
        assertFalse(ok, "renewable says no");
        assertEq(reason, code, "renewable gives the same reason");
        uint64 end = _paidUntil(who);
        uint256 bal = usd.balanceOf(who);
        uint256 owed = sales.owedOf(planA);
        vm.expectRevert(err);
        sales.renew(planA, who);
        assertEq(_paidUntil(who), end, "the end did not move");
        assertEq(usd.balanceOf(who), bal, "nothing was taken");
        assertEq(sales.owedOf(planA), owed, "nothing was written down");
    }

    /// @dev `renew` goes through, and `renewable` said it would.
    function _expectRenewWorks(address by, address who) internal {
        (bool ok, uint8 reason) = sales.renewable(planA, who);
        assertTrue(ok, "renewable says yes");
        assertEq(reason, 0);
        _renew(by, who);
    }

    // ================================================== the price ======================================================

    function test_noSubscriptionIsOfferedUntilTheRunnerSetsAPrice() public {
        _offer(0);
        (uint64 price, uint64 pending, uint64 at) = sales.effectivePrice(planA);
        assertTrue(price == 0 && pending == 0 && at == 0);
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotOffered.selector);
        sales.subscribe(planA, PRICE, 10_000);
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotOffered.selector);
        sales.giftMonths(planA, bob, 1, PRICE, 10_000);
        assertEq(usd.balanceOf(address(sales)), 0);
        assertEq(_paidUntil(alice), 0);
    }

    function test_theFirstPriceAppliesAtOnceBecauseNobodyPaysItYet() public {
        _offer(0);
        vm.expectEmit(true, false, false, true, address(sales));
        emit SubscriptionPriceSet(planA, 5e6, 0, 0);
        _offer(5e6);
        (uint64 price, uint64 pending, uint64 at) = sales.effectivePrice(planA);
        assertEq(price, 5e6);
        assertTrue(pending == 0 && at == 0, "no notice to wait for");
        _subscribeUpTo(alice, 5e6);
        assertEq(usd.balanceOf(address(sales)), 5e6);
    }

    function test_theSubscriptionPriceIsBoundedAndOnlyTheRunnerSetsIt() public {
        uint64 lo = sales.MIN_PRICE(); // read first: a call inside the arguments would use up `expectRevert`
        uint64 hi = sales.MAX_PRICE();
        vm.startPrank(founderA);
        sales.setSubscription(planA, lo);
        sales.setSubscription(planA, 0);
        sales.setSubscription(planA, hi);
        vm.expectRevert(AccessSales.PriceTooLow.selector);
        sales.setSubscription(planA, lo - 1);
        vm.expectRevert(AccessSales.PriceTooHigh.selector);
        sales.setSubscription(planA, hi + 1);
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setSubscription(planA, 1e6);
        vm.prank(founderB);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setSubscription(planA, 1e6); // the runner of another plan
        vm.prank(founderA);
        vm.expectRevert(AccessSales.UnknownPlan.selector);
        sales.setSubscription(bytes32(uint256(1)), 1e6);
    }

    function test_aRiseWaitsFourteenDaysAndIsTheEffectivePriceFromThatSecondOn() public {
        vm.expectEmit(true, false, false, true, address(sales));
        emit SubscriptionPriceSet(planA, PRICE, 10e6, uint64(T0 + 14 days));
        _offer(10e6);
        (uint64 price, uint64 pending, uint64 at) = sales.effectivePrice(planA);
        assertEq(price, PRICE, "the old price stays in force");
        assertEq(pending, 10e6);
        assertEq(at, T0 + 14 days);
        vm.warp(T0 + 14 days - 1);
        (price, pending,) = sales.effectivePrice(planA);
        assertEq(price, PRICE, "one second early");
        assertEq(pending, 10e6);
        vm.warp(T0 + 14 days);
        (price, pending, at) = sales.effectivePrice(planA);
        assertEq(price, 10e6, "due, inclusive");
        assertTrue(pending == 0 && at == 0, "nothing waits any more");
    }

    function test_aSignUpPaysTheOldPriceUpToTheSecondBeforeTheRiseAndTheNewOneAtIt() public {
        _offer(10e6);
        uint256 snap = vm.snapshotState();
        vm.warp(T0 + 14 days - 1);
        uint256 before = usd.balanceOf(alice);
        _subscribeUpTo(alice, 10e6);
        assertEq(before - usd.balanceOf(alice), PRICE, "the old price");
        vm.revertToState(snap);
        vm.warp(T0 + 14 days);
        before = usd.balanceOf(alice);
        _subscribeUpTo(alice, 10e6);
        assertEq(before - usd.balanceOf(alice), 10e6, "the new price");
    }

    /// @dev "A rise to 10 proposed on day 0 (due day 14) and a rise to 100 on day 13 gives 100 due on day 27 and 10 never applies."
    function test_riseThenRiseRestartsTheNoticeAndTheFirstRiseNeverApplies() public {
        _offer(10e6);
        vm.warp(_day(13));
        _offer(100e6);
        (uint64 price, uint64 pending, uint64 at) = sales.effectivePrice(planA);
        assertEq(price, PRICE);
        assertEq(pending, 100e6);
        assertEq(at, _day(27));
        vm.warp(_day(14));
        assertEq(_price(), PRICE, "day 14: the first rise's time came and went");
        vm.warp(_day(26));
        assertEq(_price(), PRICE);
        vm.warp(_day(27) - 1);
        assertEq(_price(), PRICE);
        vm.warp(_day(27));
        assertEq(_price(), 100e6);
        vm.warp(_day(400));
        assertEq(_price(), 100e6, "and 10 never applied");
    }

    /// @dev A smaller rise proposed while a bigger one waits also replaces it and restarts the notice.
    function test_aSmallerRiseReplacesABiggerOneAndRestartsTheNotice() public {
        _offer(100e6);
        vm.warp(_day(10));
        _offer(9e6);
        (uint64 price, uint64 pending, uint64 at) = sales.effectivePrice(planA);
        assertEq(price, PRICE);
        assertEq(pending, 9e6);
        assertEq(at, _day(24));
        vm.warp(_day(20));
        assertEq(_price(), PRICE, "the 100 never applies");
    }

    function test_riseThenFallCancelsTheRiseAndTheFallIsAtOnce() public {
        _offer(10e6);
        vm.warp(_day(5));
        vm.expectEmit(true, false, false, true, address(sales));
        emit SubscriptionPriceSet(planA, 6e6, 0, 0);
        _offer(6e6);
        (uint64 price, uint64 pending, uint64 at) = sales.effectivePrice(planA);
        assertEq(price, 6e6, "the fall applies at once");
        assertTrue(pending == 0 && at == 0, "the rise is gone");
        vm.warp(_day(400));
        assertEq(_price(), 6e6, "and never comes back");
    }

    function test_settingTheCurrentPriceAgainAlsoCancelsAWaitingRise() public {
        _offer(10e6);
        _offer(PRICE);
        (uint64 price, uint64 pending, uint64 at) = sales.effectivePrice(planA);
        assertEq(price, PRICE);
        assertTrue(pending == 0 && at == 0);
        vm.warp(_day(30));
        assertEq(_price(), PRICE);
    }

    function test_aFallIsAtOnceAndSwitchingTheSubscriptionOffIsToo() public {
        _offer(5e6);
        assertEq(_price(), 5e6);
        _offer(0);
        assertEq(_price(), 0);
    }

    /// @dev A rise that is already due is the price in force. A new rise proposed after it must not take the price back
    /// to the one before the due rise while it waits.
    function test_aNewRiseAfterADueRiseStartsFromTheDueRiseNotFromTheOldPrice() public {
        _offer(10e6);
        vm.warp(_day(20)); // the rise to 10 is due and nothing has touched the storage since
        assertEq(_price(), 10e6);
        _offer(12e6);
        (uint64 price, uint64 pending, uint64 at) = sales.effectivePrice(planA);
        assertEq(price, 10e6, "10 is still the price while 12 waits");
        assertEq(pending, 12e6);
        assertEq(at, _day(34));
        vm.warp(_day(34));
        assertEq(_price(), 12e6);
    }

    function test_aFallBelowADueRiseWinsOverTheDueRise() public {
        _offer(10e6);
        vm.warp(_day(20));
        _offer(9e6); // below the due 10, above the old 8: a fall, at once
        (uint64 price, uint64 pending,) = sales.effectivePrice(planA);
        assertEq(price, 9e6);
        assertEq(pending, 0);
    }

    // ================================================== subscribe ======================================================

    function test_aSignUpTakesOnePriceAndGivesThirtyDaysAndRenewalOn() public {
        uint256 before = usd.balanceOf(alice);
        vm.expectEmit(true, true, false, true, address(sales));
        emit Subscribed(planA, alice, uint64(T0 + 30 days), PRICE, PRICE);
        _subscribe(alice);
        assertEq(before - usd.balanceOf(alice), PRICE);
        assertEq(usd.balanceOf(address(sales)), PRICE);
        (uint64 end, uint64 max, bool renewing) = sales.subscriptionOf(planA, alice);
        assertEq(end, T0 + 30 days);
        assertEq(max, PRICE);
        assertTrue(renewing);
        assertEq(sales.owedOf(planA), 7_600_000, "the creator side at launch is 95%");
        assertEq(sales.poolOf(AccessSales.Bucket.Platform), 400_000);
    }

    function test_aSignUpMovesTheDollarsOnceAndPaysNobodyOut() public {
        vm.recordLogs();
        _subscribe(alice);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 transfers;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(usd) && logs[i].topics[0] == keccak256("Transfer(address,address,uint256)"))
            {
                ++transfers;
            }
        }
        assertEq(transfers, 1, "one pull, nobody paid out");
    }

    function test_aSignUpRefusalTakesNothingAndWritesNothing() public {
        uint256 before = usd.balanceOf(alice);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.subscribe(planA, PRICE - 1, 10_000);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        sales.subscribe(planA, PRICE, 499); // the split in force takes 500
        vm.expectRevert(AccessSales.UnknownPlan.selector);
        sales.subscribe(bytes32(uint256(1)), PRICE, 10_000);
        vm.stopPrank();
        address broke = makeAddr("broke");
        vm.prank(broke);
        vm.expectRevert(AccessSales.BalanceTooLow.selector);
        sales.subscribe(planA, PRICE, 10_000);
        address noAllowance = makeAddr("noAllowance");
        usd.mint(noAllowance, 100 * DOLLAR);
        vm.prank(noAllowance);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        sales.subscribe(planA, PRICE, 10_000);
        assertEq(usd.balanceOf(alice), before);
        assertEq(usd.balanceOf(address(sales)), 0);
        assertEq(_paidUntil(alice), 0);
    }

    function test_theCeilingHoldsToTheUnitAndAPriceThatRoseAfterTheScreenWasDrawnTakesNothing() public {
        _offer(10e6);
        vm.warp(_day(14)); // the rise is due: the screen said 8.00
        vm.prank(alice);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.subscribe(planA, PRICE, 10_000);
        assertEq(usd.balanceOf(address(sales)), 0);
        vm.prank(alice);
        sales.subscribe(planA, 10e6, 10_000); // exactly the price is enough
        assertEq(_maxPrice(alice), 10e6);
    }

    function test_aCeilingOfUnlimitedIsStoredAsTheTopOfTheSlot() public {
        vm.prank(alice);
        sales.subscribe(planA, type(uint256).max, 10_000);
        assertEq(_maxPrice(alice), type(uint64).max);
        uint64 top = sales.MAX_PRICE();
        _offer(top);
        usd.mint(alice, top); // enough for the most a month can cost
        vm.warp(_day(28));
        _expectRenewWorks(bob, alice); // no price is above the top of the slot
        assertEq(_paidUntil(alice), _day(60));
    }

    /// @dev A ceiling too big for the slot is stored as the top of it, never cut off at 64 bits (a cut would store a small or
    /// zero ceiling and every renewal would then refuse the price).
    function test_guard_aCeilingAbove64BitsIsStoredAsTheTop() public {
        vm.prank(alice);
        sales.subscribe(planA, uint256(type(uint64).max) + 1, 10_000);
        assertEq(_maxPrice(alice), type(uint64).max);
        vm.prank(bob);
        sales.subscribe(planA, 1e25, 10_000);
        assertEq(_maxPrice(bob), type(uint64).max);
    }

    function testFuzz_guard_aCeilingAbove64BitsIsStoredAsTheTop(uint256 ceiling) public {
        ceiling = bound(ceiling, uint256(type(uint64).max) + 1, type(uint256).max);
        vm.prank(alice);
        sales.subscribe(planA, ceiling, 10_000);
        assertEq(_maxPrice(alice), type(uint64).max);
    }

    function test_accessEndsExactlyAtPaidUntilForPostsAndPeriods() public {
        uint32 n = _publish(0, 0);
        _subscribe(alice);
        vm.warp(_day(30) - 1);
        assertTrue(_open(alice, n));
        assertTrue(_periodOpen(alice, 0));
        assertEq(sales.why(alice, sales.itemId(planA, n)), SUBSCRIPTION);
        assertEq(_why(alice, planA, 0), SUBSCRIPTION);
        vm.warp(_day(30));
        assertFalse(_open(alice, n), "ended at the second it was paid to");
        assertFalse(_periodOpen(alice, 0));
        assertEq(sales.why(alice, sales.itemId(planA, n)), 0);
    }

    function test_aSubscriptionCoversExistingAndFuturePostsAndPeriodsThatHaveStarted() public {
        uint32 first = _publish(4e6, 0);
        _subscribe(alice);
        vm.warp(_day(10));
        uint32 later = _publish(4e6, NOT_FOR_SALE);
        assertTrue(_open(alice, first), "a post that existed before");
        assertTrue(_open(alice, later), "a post made after the sign-up, and not for sale on its own");
        assertFalse(_open(alice, later + 1), "a post that does not exist");
        assertTrue(_periodOpen(alice, 0));
        assertFalse(_periodOpen(alice, 1), "a period that has not started is closed to everyone");
        vm.warp(_day(28));
        _renew(bob, alice);
        vm.warp(_day(31));
        assertTrue(_periodOpen(alice, 1), "it opens when it starts");
        assertFalse(_periodOpen(alice, 2));
    }

    function test_aSubscriptionOpensNothingOnAnotherPlanAndNothingForAnotherPerson() public {
        uint32 n = _publish(0, 0);
        _subscribe(alice);
        assertFalse(_open(bob, n));
        vm.prank(founderB);
        sales.publishItem(planB, 0, 0, 0, _lock(planB, 0), _list(planB, 0));
        assertFalse(sales.hasAccess(alice, sales.itemId(planB, 0)));
        assertFalse(sales.hasAccess(alice, _id(planB, 0)));
    }

    /// @dev A subscription is not for good, so it does not count as owning (3.5): the person can still buy a post.
    function test_aSubscriberCanStillBuyAPostAndKeepsItAfterTheSubscriptionEnds() public {
        uint32 n = _publish(4e6, 0);
        _subscribe(alice);
        vm.prank(alice);
        sales.buyItem(planA, n, alice, 4e6, 10_000);
        assertEq(sales.why(alice, sales.itemId(planA, n)), 2, "bought is found before the subscription");
        vm.warp(_day(40));
        assertTrue(_open(alice, n));
        assertEq(sales.why(alice, sales.itemId(planA, n)), 2);
    }

    function test_theSubscriptionRowSitsAfterFreeBoughtAndPassAndBeforeBackingAndTheSeller() public {
        uint32 n = _publish(4e6, BACKERS);
        bytes memory id = sales.itemId(planA, n);
        _back(treasuryA, alice, 10 * DOLLAR);
        assertEq(sales.why(alice, id), BACKING_REASON, "backing alone");
        _subscribe(alice);
        assertEq(sales.why(alice, id), SUBSCRIPTION, "a subscription is found before backing");
        vm.prank(founderA);
        sales.setPassPrices(planA, 20e6, 0, 0);
        vm.prank(alice);
        sales.buyPass(planA, AccessSales.Scope.SoFar, alice, 20e6, 10_000);
        assertEq(sales.why(alice, id), PASS_REASON, "a pass is found before a subscription");
        vm.prank(founderA);
        sales.setItem(planA, n, 4e6, BACKERS | FREE);
        assertEq(sales.why(alice, id), 1, "free is found before everything");
        // the plan's own runner who also subscribes: the subscription row comes before the team row
        vm.prank(founderA);
        sales.setItem(planA, n, 4e6, 0);
        assertEq(sales.why(founderA, id), SELLER_REASON, "the runner alone");
        _rich(founderA);
        _subscribe(founderA);
        assertEq(sales.why(founderA, id), SUBSCRIPTION);
        assertEq(sales.why(bob, id), 0);
    }

    function test_forAPeriodTheSubscriptionRowIsFirstThenThePassThenBacking() public {
        _publish(0, 0);
        _back(treasuryA, alice, 10 * DOLLAR);
        assertEq(_why(alice, planA, 0), BACKING_REASON);
        vm.prank(founderA);
        sales.setPassPrices(planA, 20e6, 0, 0);
        vm.prank(alice);
        sales.buyPass(planA, AccessSales.Scope.SoFar, alice, 20e6, 10_000);
        assertEq(_why(alice, planA, 0), PASS_REASON, "a pass is found before backing");
        _subscribe(alice);
        assertEq(_why(alice, planA, 0), SUBSCRIPTION, "a subscription is found before a pass");
    }

    function test_aBackerWhoAlsoSubscribesKeepsBothAndNothingIsChargedTwice() public {
        uint32 n = _publish(4e6, BACKERS);
        _back(treasuryA, alice, 10 * DOLLAR);
        _checkIn(alice); // written down as backing in the period the post was made in
        uint256 before = usd.balanceOf(alice);
        _subscribe(alice);
        assertEq(before - usd.balanceOf(alice), PRICE, "backing is not a discount and not a charge");
        vm.warp(_day(31));
        assertEq(
            sales.why(alice, sales.itemId(planA, n)), BACKING_REASON, "when the subscription ends backing is found"
        );
    }

    // ================================================== the end of access, as one number ================================

    /// @dev Day 0 pay (to 30); day 28 renew (to 60); day 40 cancel (still 60); day 41 subscribe again: day 90, not day 71.
    function test_cancelThenSubscribeOnDayFortyOneEndsOnDayNinetyNotSeventyOne() public {
        _subscribe(alice);
        assertEq(_paidUntil(alice), _day(30));
        vm.warp(_day(28));
        _renew(bob, alice);
        assertEq(_paidUntil(alice), _day(60));
        vm.warp(_day(40));
        _cancel(alice);
        assertEq(_paidUntil(alice), _day(60), "cancel keeps what was paid");
        vm.warp(_day(41));
        _subscribe(alice);
        assertEq(_paidUntil(alice), _day(90), "60 + 30, prepaid days are never lost");
        assertTrue(_renewing(alice), "subscribing switches renewal back on");
    }

    /// @dev The other branch of the same timeline: on day 41 the person taps "keep my subscription" instead.
    function test_resumeOnDayFortyOneKeepsDaySixtyAndTheNextPullIsInTheWindowFromDayFiftySeven() public {
        _subscribe(alice);
        vm.warp(_day(28));
        _renew(bob, alice);
        vm.warp(_day(40));
        _cancel(alice);
        vm.warp(_day(41));
        uint256 before = usd.balanceOf(alice);
        vm.expectEmit(true, true, false, true, address(sales));
        emit Resumed(planA, alice, PRICE);
        vm.prank(alice);
        sales.resume(planA, PRICE);
        assertEq(usd.balanceOf(alice), before, "no payment");
        assertEq(_paidUntil(alice), _day(60));
        assertTrue(_renewing(alice));
        vm.warp(_day(57) - 1);
        _expectRenewRefused(alice, AccessSales.TooEarly.selector, sales.RENEW_TOO_EARLY());
        vm.warp(_day(57));
        _expectRenewWorks(bob, alice);
        assertEq(_paidUntil(alice), _day(90));
    }

    /// @dev "Ben gifted Ana 6 months on day 0 (she had paid to day 30, so she is paid to day 210); on day 20 Ana subscribes:
    /// day 240 (210 + 30), never day 50."
    function test_giftThenSubscribeAddsToTheGiftAndNeverLowersTheEnd() public {
        _subscribe(alice);
        _gift(bob, alice, 6);
        assertEq(_paidUntil(alice), _day(210));
        vm.warp(_day(20));
        _subscribe(alice);
        assertEq(_paidUntil(alice), _day(240));
    }

    function test_subscribeInsideTheRenewalWindowAddsAFullMonthToTheEnd() public {
        _subscribe(alice);
        vm.warp(_day(28)); // inside the window, which opens on day 27
        _subscribe(alice);
        assertEq(_paidUntil(alice), _day(60), "30 + 30, not 28 + 30");
    }

    function test_subscribeTwiceInTheSameSecondPaysTwiceAndGivesSixtyDays() public {
        _subscribe(alice);
        _subscribe(alice);
        assertEq(_paidUntil(alice), _day(60));
        assertEq(usd.balanceOf(address(sales)), 2 * PRICE);
    }

    function test_afterTheEndASignUpStartsFreshFromNow() public {
        _subscribe(alice);
        vm.warp(_day(70)); // past the end and past the renewal window
        assertFalse(_periodOpen(alice, 0));
        _subscribe(alice);
        assertEq(_paidUntil(alice), _day(100), "from now, not from the old end");
    }

    function test_theEndNeverMovesBackInTheSameSecondAsItsOwnEnd() public {
        _subscribe(alice);
        vm.warp(_day(30)); // the very second it runs out
        assertFalse(_periodOpen(alice, 0));
        _subscribe(alice);
        assertEq(_paidUntil(alice), _day(60));
    }

    function test_aPaymentThatWouldEndMoreThanAYearAheadIsRefusedToTheSecond() public {
        _gift(bob, alice, 12); // paid to day 360
        assertEq(_paidUntil(alice), _day(360));
        uint256 snap = vm.snapshotState();
        // 360 + 30 = 390; it may be at most `now + 365`, so from day 25 on, to the second
        vm.warp(_day(25) - 1);
        vm.prank(alice);
        vm.expectRevert(AccessSales.TooFarAhead.selector);
        sales.subscribe(planA, PRICE, 10_000);
        vm.revertToState(snap);
        vm.warp(_day(25));
        _subscribe(alice);
        assertEq(_paidUntil(alice), _day(390));
    }

    function test_aGiftThatWouldEndMoreThanAYearAheadIsRefusedToTheSecond() public {
        _subscribe(alice); // paid to day 30
        uint256 snap = vm.snapshotState();
        // twelve more months end on day 390: allowed from day 25 on, when that is exactly 365 days ahead
        vm.warp(_day(25) - 1);
        vm.prank(bob);
        vm.expectRevert(AccessSales.TooFarAhead.selector);
        sales.giftMonths(planA, alice, 12, type(uint256).max, 10_000);
        vm.revertToState(snap);
        vm.warp(_day(25));
        _gift(bob, alice, 12);
        assertEq(_paidUntil(alice), _day(390));
    }

    // ================================================== renew: the window ==============================================

    function test_theWindowOpensThreeDaysBeforeTheEndToTheSecond() public {
        _subscribe(alice);
        uint256 snap = vm.snapshotState();
        vm.warp(_day(27) - 1);
        _expectRenewRefused(alice, AccessSales.TooEarly.selector, sales.RENEW_TOO_EARLY());
        vm.revertToState(snap);
        vm.warp(_day(27));
        _expectRenewWorks(bob, alice);
        assertEq(_paidUntil(alice), _day(60), "the new end counts from the old end, not from day 27");
    }

    function test_theWindowClosesSevenDaysAfterTheEndToTheSecond() public {
        _subscribe(alice);
        uint256 snap = vm.snapshotState();
        vm.warp(_day(37));
        _expectRenewWorks(bob, alice);
        assertEq(_paidUntil(alice), _day(67), "a late renewal counts from the day it happens");
        vm.revertToState(snap);
        vm.warp(_day(37) + 1);
        _expectRenewRefused(alice, AccessSales.TooLate.selector, sales.RENEW_TOO_LATE());
    }

    function test_theLastSecondBeforeTheEndAndTheEndItselfAreBothInsideTheWindow() public {
        _subscribe(alice);
        uint256 snap = vm.snapshotState();
        vm.warp(_day(30) - 1);
        _renew(bob, alice);
        assertEq(_paidUntil(alice), _day(60));
        vm.revertToState(snap);
        vm.warp(_day(30));
        _renew(bob, alice);
        assertEq(_paidUntil(alice), _day(60), "later of the end and now: exactly on the end");
    }

    /// @dev "Prepaid months (gift) in the middle of a cycle: added to paid_until; the next renewal window moves with it."
    function test_aGiftMovesTheRenewalWindowWithTheEnd() public {
        _subscribe(alice);
        _gift(bob, alice, 2); // paid to day 90
        vm.warp(_day(28));
        _expectRenewRefused(alice, AccessSales.TooEarly.selector, sales.RENEW_TOO_EARLY());
        vm.warp(_day(87) - 1);
        _expectRenewRefused(alice, AccessSales.TooEarly.selector, sales.RENEW_TOO_EARLY());
        vm.warp(_day(87));
        _expectRenewWorks(bob, alice);
        assertEq(_paidUntil(alice), _day(120));
    }

    /// @dev A keeper that was slow is not paid for the days nobody could watch.
    function test_aSlowKeeperChargesNothingForTheGap() public {
        _subscribe(alice);
        vm.warp(_day(35)); // five days late: no access since day 30
        assertFalse(_periodOpen(alice, 0));
        _renew(bob, alice);
        assertEq(_paidUntil(alice), _day(65), "30 days from the renewal day, not from day 60");
        assertTrue(_periodOpen(alice, 0));
    }

    /// @dev "At most one pull per cycle": the second renew in a row is refused, in the same second and after it.
    function test_aSecondRenewInARowIsRefusedAndOnlyOnePriceIsTaken() public {
        _subscribe(alice);
        vm.warp(_day(28));
        _renew(bob, alice);
        uint256 afterFirst = usd.balanceOf(alice);
        _expectRenewRefused(alice, AccessSales.TooEarly.selector, sales.RENEW_TOO_EARLY());
        vm.prank(carol);
        vm.expectRevert(AccessSales.TooEarly.selector);
        sales.renew(planA, alice);
        assertEq(usd.balanceOf(alice), afterFirst);
        assertEq(_paidUntil(alice), _day(60));
        assertEq(usd.balanceOf(address(sales)), 2 * PRICE, "two prices in all, for two months");
    }

    /// @dev The late edge too: a renewal on the last second leaves nothing for a second one.
    function test_aRenewalOnTheLastSecondOfTheWindowStillLeavesNoRoomForASecond() public {
        _subscribe(alice);
        vm.warp(_day(37));
        _renew(bob, alice);
        _expectRenewRefused(alice, AccessSales.TooEarly.selector, sales.RENEW_TOO_EARLY());
    }

    function test_anyoneMayRenewButOnlyTheSubscribersDollarsMove() public {
        _subscribe(alice);
        vm.warp(_day(28));
        uint256 bobBefore = usd.balanceOf(bob);
        uint256 aliceBefore = usd.balanceOf(alice);
        vm.expectEmit(true, true, true, true, address(sales));
        emit Renewed(planA, alice, bob, uint64(_day(60)), PRICE);
        _renew(bob, alice);
        assertEq(usd.balanceOf(bob), bobBefore, "the caller pays nothing");
        assertEq(aliceBefore - usd.balanceOf(alice), PRICE);
        assertEq(sales.owedOf(planA), 15_200_000, "two months at 95%");
    }

    function test_aRenewalWritesTheFourPartsLikeASale() public {
        _subscribe(alice);
        vm.warp(_day(28));
        _renew(bob, alice);
        (uint256 creator, uint256 platform,,) = sales.splitOf(PRICE);
        assertEq(sales.owedOf(planA), 2 * creator);
        assertEq(sales.poolOf(AccessSales.Bucket.Platform), 2 * platform);
        assertEq(usd.balanceOf(address(sales)), 2 * PRICE);
    }

    function test_renewalRefusesAStrangerWhoNeverSubscribedAndAnUnknownPlan() public {
        _expectRenewRefused(alice, AccessSales.NoSubscription.selector, sales.RENEW_NO_SUBSCRIPTION());
        vm.expectRevert(AccessSales.NoSubscription.selector);
        sales.renew(planB, alice);
    }

    // ================================================== renew: the price and the wallet ================================

    function test_aRenewalNeverPullsMoreThanTheSubscribersMaxPrice() public {
        _subscribe(alice); // agreed to 8.00
        _offer(10e6);
        vm.warp(_day(14)); // the rise applies
        vm.warp(_day(28));
        uint64 end = _paidUntil(alice);
        _expectRenewRefused(alice, AccessSales.PriceAboveMax.selector, sales.RENEW_PRICE_ABOVE_MAX());
        assertEq(_paidUntil(alice), end, "the subscription simply ends at the end of the paid month");
        vm.warp(_day(30));
        assertFalse(_periodOpen(alice, 0));
    }

    function test_theMaxPriceEdgeIsToTheUnit() public {
        _offer(10e6);
        vm.warp(_day(14));
        // alice subscribed at 8.00 before the rise: simulate by raising her ceiling from 8.00 afterwards, one unit at a time
        _subscribeUpTo(bob, 10e6); // on day 14, so paid to day 44 and the window opens on day 41
        vm.warp(_day(41));
        vm.prank(bob);
        sales.setMaxPrice(planA, 10e6 - 1);
        _expectRenewRefused(bob, AccessSales.PriceAboveMax.selector, sales.RENEW_PRICE_ABOVE_MAX());
        vm.prank(bob);
        sales.setMaxPrice(planA, 10e6);
        _expectRenewWorks(carol, bob);
        assertEq(_paidUntil(bob), _day(44) + 30 days);
    }

    function test_afterARiseASubscriberKeepsGoingByRaisingTheirOwnCeilingInsideTheWindow() public {
        _subscribe(alice);
        _offer(10e6);
        vm.warp(_day(28));
        _expectRenewRefused(alice, AccessSales.PriceAboveMax.selector, sales.RENEW_PRICE_ABOVE_MAX());
        vm.prank(alice);
        sales.setMaxPrice(planA, 10e6);
        uint256 before = usd.balanceOf(alice);
        _expectRenewWorks(bob, alice);
        assertEq(before - usd.balanceOf(alice), 10e6, "paid at the new price");
        assertEq(_paidUntil(alice), _day(60));
    }

    /// @dev Months already paid are never repriced: a rise changes only what the next pull costs.
    function test_aRiseNeverTouchesMonthsAlreadyPaid() public {
        _subscribe(alice);
        _gift(bob, alice, 3);
        uint64 end = _paidUntil(alice);
        _offer(100e6);
        vm.warp(_day(14));
        assertEq(_paidUntil(alice), end);
        assertTrue(_periodOpen(alice, 0));
    }

    function test_aRiseDueInTheVerySecondOfARenewalIsPaidAtTheNewPriceAndOneSecondEarlierAtTheOld() public {
        _subscribeUpTo(alice, 20e6);
        _subscribeUpTo(bob, 20e6);
        // paid to day 30; the rise is proposed on day 14 and is due on day 28
        vm.warp(_day(14));
        _offer(10e6);
        vm.warp(_day(28) - 1);
        uint256 aliceBefore = usd.balanceOf(alice);
        _renew(carol, alice);
        assertEq(aliceBefore - usd.balanceOf(alice), PRICE, "one second before: the old price");
        vm.warp(_day(28));
        uint256 bobBefore = usd.balanceOf(bob);
        _renew(carol, bob);
        assertEq(bobBefore - usd.balanceOf(bob), 10e6, "in the second it is due: the new price");
    }

    function test_aWalletThatCannotPayIsToldWhichAndTheSubscriptionJustEnds() public {
        address dana = makeAddr("dana");
        _fund(dana, PRICE); // one month, no allowance for the next
        _subscribe(dana);
        vm.warp(_day(28));
        usd.mint(dana, 100 * DOLLAR);
        vm.prank(dana);
        usd.approve(address(sales), 0);
        _expectRenewRefused(dana, AccessSales.AllowanceTooLow.selector, sales.RENEW_ALLOWANCE_TOO_LOW());
        vm.prank(dana);
        usd.approve(address(sales), type(uint256).max);
        address spender = makeAddr("spender");
        uint256 all = usd.balanceOf(dana);
        vm.prank(dana);
        usd.transfer(spender, all);
        _expectRenewRefused(dana, AccessSales.BalanceTooLow.selector, sales.RENEW_BALANCE_TOO_LOW());
        assertTrue(_renewing(dana), "refusing does not switch renewal off");
    }

    /// @dev "(alt) 60: allowance used up, so the pull fails; the person tops up on day 63 and any caller renews: day 93."
    function test_aTopUpOnDaySixtyThreeRenewsToDayNinetyThree() public {
        address dana = makeAddr("dana");
        _fund(dana, 2 * PRICE); // an approval for exactly two months
        usd.mint(dana, 100 * DOLLAR); // dollars to spare: the approval is what runs out
        _subscribe(dana);
        vm.warp(_day(28));
        _renew(bob, dana);
        assertEq(_paidUntil(dana), _day(60));
        vm.warp(_day(60));
        _expectRenewRefused(dana, AccessSales.AllowanceTooLow.selector, sales.RENEW_ALLOWANCE_TOO_LOW());
        assertFalse(sales.hasAccess(dana, _id(planA, 1)), "no access from day 60");
        vm.warp(_day(63));
        _fund(dana, PRICE);
        _expectRenewWorks(bob, dana);
        assertEq(_paidUntil(dana), _day(93), "the days 60 to 63 were not paid for");
    }

    /// @dev "(alt) 68: still not renewed after the 7 days: ended; must subscribe again."
    function test_afterTheSevenDaysTheSubscriberMustSubscribeAgain() public {
        address dana = makeAddr("dana");
        _fund(dana, PRICE);
        _subscribe(dana);
        vm.warp(_day(37) + 1);
        _fund(dana, 10 * PRICE);
        _expectRenewRefused(dana, AccessSales.TooLate.selector, sales.RENEW_TOO_LATE());
        _subscribe(dana);
        assertEq(_paidUntil(dana), _day(37) + 1 + 30 days);
    }

    function test_aRenewalForAPlanThatSwitchedItsSubscriptionOffIsRefused() public {
        _subscribe(alice);
        _offer(0);
        vm.warp(_day(28));
        _expectRenewRefused(alice, AccessSales.NotOffered.selector, sales.RENEW_NOT_OFFERED());
        assertTrue(_periodOpen(alice, 0), "what was paid for keeps opening");
    }

    /// @dev "The first renewal after signing up succeeds: the app approves `maxPrice` times 12 (the next year at the agreed
    /// price), not one price." Twelve prices pay for the sign-up and eleven renewals; a twelfth renewal finds nothing left.
    function test_aNewSubscribersFirstRenewalSucceedsWithTheApprovalTheAppMakes() public {
        address dana = makeAddr("dana");
        _fund(dana, 12 * uint256(PRICE));
        usd.mint(dana, 100 * DOLLAR); // dollars to spare: the approval is what runs out
        _subscribe(dana);
        for (uint256 i; i < 11; ++i) {
            vm.warp(_day(30 * (i + 1) - 2));
            _expectRenewWorks(bob, dana);
            assertEq(_paidUntil(dana), _day(30 * (i + 2)));
        }
        assertEq(usd.allowance(dana, address(sales)), 0, "twelve months used the whole approval");
        vm.warp(_day(30 * 12 - 2));
        _expectRenewRefused(dana, AccessSales.AllowanceTooLow.selector, sales.RENEW_ALLOWANCE_TOO_LOW());
    }

    /// @dev What a screen that approved only one price would live through: the sign-up works and the first renewal cannot.
    function test_anApprovalOfOnePriceCannotPayTheFirstRenewal() public {
        address dana = makeAddr("dana");
        _fund(dana, 100 * DOLLAR);
        vm.prank(dana);
        usd.approve(address(sales), PRICE);
        _subscribe(dana);
        vm.warp(_day(28));
        _expectRenewRefused(dana, AccessSales.AllowanceTooLow.selector, sales.RENEW_ALLOWANCE_TOO_LOW());
    }

    function test_aDollarThatKeepsAFeeIsRefusedOnSignUpRenewalAndGiftAndNothingMoves() public {
        _subscribe(alice);
        usd.setFees(100, 0);
        vm.prank(bob);
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        sales.subscribe(planA, PRICE, 10_000);
        vm.prank(bob);
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        sales.giftMonths(planA, carol, 2, PRICE, 10_000);
        vm.warp(_day(28));
        uint64 end = _paidUntil(alice);
        vm.prank(bob);
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        sales.renew(planA, alice);
        assertEq(_paidUntil(alice), end);
        assertEq(_paidUntil(bob), 0);
        assertEq(_paidUntil(carol), 0);
    }

    // ================================================== cancel, resume, max price ======================================

    function test_cancelKeepsAccessToTheEndAndStopsEveryPull() public {
        _subscribe(alice);
        vm.warp(_day(10));
        vm.expectEmit(true, true, false, true, address(sales));
        emit Cancelled(planA, alice, uint64(_day(30)));
        uint256 before = usd.balanceOf(alice);
        _cancel(alice);
        assertEq(usd.balanceOf(alice), before, "no refund and no charge");
        assertEq(_paidUntil(alice), _day(30), "paid_until is not touched");
        assertFalse(_renewing(alice));
        assertTrue(_periodOpen(alice, 0));
        vm.warp(_day(27));
        _expectRenewRefused(alice, AccessSales.NotRenewing.selector, sales.RENEW_NOT_RENEWING());
        vm.warp(_day(30) - 1);
        _expectRenewRefused(alice, AccessSales.NotRenewing.selector, sales.RENEW_NOT_RENEWING());
        assertTrue(_periodOpen(alice, 0), "still open on the last second");
        vm.warp(_day(30));
        assertFalse(_periodOpen(alice, 0), "and over when it was paid to");
    }

    function test_cancelNeedsASubscriptionAndASwitchedOnRenewal() public {
        vm.prank(alice);
        vm.expectRevert(AccessSales.NoSubscription.selector);
        sales.cancel(planA);
        _subscribe(alice);
        _cancel(alice);
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotRenewing.selector);
        sales.cancel(planA);
    }

    /// @dev "A stranger calls renew right after the person cancelled in the same block": order decides.
    function test_aRenewalThatLandsBeforeTheCancelCostsOneMonthAndTheCancelStopsTheNext() public {
        _subscribe(alice);
        vm.warp(_day(28));
        _renew(bob, alice);
        _cancel(alice);
        assertEq(_paidUntil(alice), _day(60), "the month was paid, no refunds");
        vm.warp(_day(58));
        _expectRenewRefused(alice, AccessSales.NotRenewing.selector, sales.RENEW_NOT_RENEWING());
    }

    function test_aRenewalThatLandsAfterTheCancelPullsNothing() public {
        _subscribe(alice);
        vm.warp(_day(28));
        _cancel(alice);
        _expectRenewRefused(alice, AccessSales.NotRenewing.selector, sales.RENEW_NOT_RENEWING());
        assertEq(usd.balanceOf(address(sales)), PRICE);
    }

    function test_resumeSwitchesRenewalBackOnWithoutPayingAndSetsTheCeiling() public {
        _subscribe(alice);
        _cancel(alice);
        vm.warp(_day(29));
        vm.prank(alice);
        sales.resume(planA, 12e6);
        assertTrue(_renewing(alice));
        assertEq(_maxPrice(alice), 12e6);
        assertEq(_paidUntil(alice), _day(30));
        assertEq(usd.balanceOf(address(sales)), PRICE, "nothing was pulled");
    }

    function test_resumeIsRefusedWhenRenewalIsAlreadyOnWhenThereIsNoRecordAndWhenAccessHasEnded() public {
        vm.prank(alice);
        vm.expectRevert(AccessSales.NoSubscription.selector);
        sales.resume(planA, PRICE);
        _subscribe(alice);
        vm.prank(alice);
        vm.expectRevert(AccessSales.AlreadyRenewing.selector);
        sales.resume(planA, PRICE);
        _cancel(alice);
        vm.warp(_day(30) - 1);
        vm.prank(alice);
        sales.resume(planA, PRICE); // the last second of access: allowed
        _cancel(alice);
        vm.warp(_day(30));
        vm.prank(alice);
        vm.expectRevert(AccessSales.TooLate.selector);
        sales.resume(planA, PRICE); // the second access ends: subscribe instead
        assertFalse(_renewing(alice));
    }

    function test_resumeOfARenewingButLapsedSubscriptionSaysSubscribeAgain() public {
        _subscribe(alice); // renewal still on
        vm.warp(_day(40));
        vm.prank(alice);
        vm.expectRevert(AccessSales.TooLate.selector);
        sales.resume(planA, PRICE);
    }

    /// @dev "A person whose months were gifted and who now wants renewal."
    function test_aGiftedPersonCanSwitchRenewalOnWithoutPayingAndThenRenewsInTheWindow() public {
        _gift(bob, alice, 2); // paid to day 60, renewal never switched on
        assertFalse(_renewing(alice));
        assertEq(_maxPrice(alice), 0);
        vm.warp(_day(58));
        _expectRenewRefused(alice, AccessSales.NotRenewing.selector, sales.RENEW_NOT_RENEWING());
        vm.prank(alice);
        sales.resume(planA, PRICE);
        _expectRenewWorks(bob, alice);
        assertEq(_paidUntil(alice), _day(90));
    }

    function test_setMaxPriceChangesOnlyTheCeiling() public {
        _subscribe(alice);
        _cancel(alice);
        vm.expectEmit(true, true, false, true, address(sales));
        emit MaxPriceSet(planA, alice, 20e6);
        vm.prank(alice);
        sales.setMaxPrice(planA, 20e6);
        assertEq(_maxPrice(alice), 20e6);
        assertFalse(_renewing(alice), "renewal stays as it was");
        assertEq(_paidUntil(alice), _day(30));
        vm.prank(bob);
        vm.expectRevert(AccessSales.NoSubscription.selector);
        sales.setMaxPrice(planA, 20e6);
    }

    function test_nobodyElsesCancelResumeOrCeilingTouchesMySubscription() public {
        _subscribe(alice);
        vm.prank(bob);
        vm.expectRevert(AccessSales.NoSubscription.selector);
        sales.cancel(planA); // bob has none; he cannot reach alice's through the plan key
        assertTrue(_renewing(alice));
        assertEq(_maxPrice(alice), PRICE);
    }

    // ================================================== gifts of months ================================================

    function test_aGiftPaysMonthsTimesThePriceAndMovesTheRecipientsEndNotThePayers() public {
        uint256 bobBefore = usd.balanceOf(bob);
        vm.expectEmit(true, true, true, true, address(sales));
        emit Gifted(planA, alice, bob, 6, uint64(_day(180)), 6 * uint256(PRICE));
        _gift(bob, alice, 6);
        assertEq(bobBefore - usd.balanceOf(bob), 48e6);
        assertEq(_paidUntil(alice), _day(180));
        assertEq(_paidUntil(bob), 0, "the payer got nothing");
        assertTrue(_periodOpen(alice, 0));
        assertFalse(_periodOpen(bob, 0));
        assertEq(sales.owedOf(planA), 45_600_000, "95% of 48.00, written down once");
        (uint256 creator, uint256 platform,,) = sales.splitOf(48e6);
        assertEq(sales.owedOf(planA), creator);
        assertEq(sales.poolOf(AccessSales.Bucket.Platform), platform);
    }

    /// @dev "A ceiling of 8.00 protects a 6-month gift priced 48.00."
    function test_theCeilingOfAGiftIsPerMonthToTheUnit() public {
        vm.prank(bob);
        sales.giftMonths(planA, alice, 6, PRICE, 10_000);
        assertEq(_paidUntil(alice), _day(180));
        vm.prank(bob);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.giftMonths(planA, carol, 6, PRICE - 1, 10_000);
        assertEq(_paidUntil(carol), 0);
        vm.prank(bob);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        sales.giftMonths(planA, carol, 6, PRICE, 499);
    }

    function test_aGiftIsForOneToTwelveMonthsToARealAddress() public {
        vm.startPrank(bob);
        vm.expectRevert(AccessSales.BadMonths.selector);
        sales.giftMonths(planA, alice, 0, PRICE, 10_000);
        vm.expectRevert(AccessSales.BadMonths.selector);
        sales.giftMonths(planA, alice, 13, PRICE, 10_000);
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.giftMonths(planA, address(0), 1, PRICE, 10_000);
        vm.expectRevert(AccessSales.UnknownPlan.selector);
        sales.giftMonths(bytes32(uint256(1)), alice, 1, PRICE, 10_000);
        sales.giftMonths(planA, alice, 1, PRICE, 10_000);
        sales.giftMonths(planA, carol, 12, PRICE, 10_000);
        vm.stopPrank();
        assertEq(_paidUntil(alice), _day(30));
        assertEq(_paidUntil(carol), _day(360));
    }

    function test_aGiftTakesNothingFromAPayerWhoCannotPay() public {
        address dana = makeAddr("dana");
        _fund(dana, 47_999_999); // one unit short of six months
        vm.prank(dana);
        vm.expectRevert(AccessSales.BalanceTooLow.selector);
        sales.giftMonths(planA, alice, 6, PRICE, 10_000);
        usd.mint(dana, 1);
        vm.prank(dana);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        sales.giftMonths(planA, alice, 6, PRICE, 10_000); // dollars now, allowance still one short
        assertEq(_paidUntil(alice), 0);
        vm.prank(dana);
        usd.approve(address(sales), 48e6);
        vm.prank(dana);
        sales.giftMonths(planA, alice, 6, PRICE, 10_000);
        assertEq(_paidUntil(alice), _day(180));
    }

    /// @dev A gift never changes whether the person renews and never moves their end back.
    function test_aGiftNeverChangesWhetherThePersonRenewsOrTheirCeiling() public {
        _subscribe(alice);
        _cancel(alice);
        _gift(bob, alice, 3);
        assertFalse(_renewing(alice), "a gift does not switch renewal on");
        assertEq(_maxPrice(alice), PRICE, "nor touch the ceiling");
        assertEq(_paidUntil(alice), _day(120));
        _subscribe(carol);
        _gift(bob, carol, 1);
        assertTrue(_renewing(carol), "nor switch it off");
    }

    function test_aGiftToYourselfIsAPrepayment() public {
        _gift(alice, alice, 12);
        assertEq(_paidUntil(alice), _day(360));
        assertFalse(_renewing(alice));
    }

    function test_aGiftAfterTheEndStartsFromNow() public {
        _subscribe(alice);
        vm.warp(_day(50));
        _gift(bob, alice, 2);
        assertEq(_paidUntil(alice), _day(110), "from now, not from the old end");
    }

    function test_aGiftIsPaidAtThePriceOfThatSecondAndALaterRiseNeverTouchesIt() public {
        _offer(10e6);
        vm.warp(_day(14) - 1);
        vm.prank(bob);
        sales.giftMonths(planA, alice, 6, PRICE, 10_000);
        assertEq(usd.balanceOf(address(sales)), 48e6, "six months at the old price");
        vm.warp(_day(14));
        vm.prank(bob);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.giftMonths(planA, carol, 6, PRICE, 10_000);
        vm.prank(bob);
        sales.giftMonths(planA, carol, 6, 10e6, 10_000);
        assertEq(usd.balanceOf(address(sales)), 48e6 + 60e6, "six months at the new price, all of them");
        assertEq(_paidUntil(alice), _day(14) - 1 + 180 days, "paid from the second of the gift");
    }

    // ================================================== the owner's pause ==============================================

    function test_onlyTheOwnerPausesAndPausingTwiceOrUnpausingWhenNotPausedDoesNothing() public {
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.pause();
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.unpause();
        vm.startPrank(salesOwner);
        sales.unpause(); // not paused: nothing, and the time is not noted
        assertEq(sales.unpausedAt(), 0);
        sales.pause();
        sales.pause();
        assertTrue(sales.paused());
        vm.warp(_day(3));
        sales.unpause();
        sales.unpause();
        vm.stopPrank();
        assertFalse(sales.paused());
        assertEq(sales.unpausedAt(), _day(3));
    }

    function test_aPauseStopsEverySaleAndEveryRenewalAndNothingElse() public {
        uint32 n = _publish(4e6, 0);
        _subscribe(alice);
        _cancel(alice);
        vm.prank(founderA);
        sales.setPassPrices(planA, 20e6, 0, 0);
        vm.warp(_day(28));
        vm.prank(salesOwner);
        sales.pause();
        // what stops
        vm.startPrank(founderA);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.publishItem(planA, 1, 4e6, 0, _lock(planA, 1), _list(planA, 1));
        AccessSales.ItemIn[] memory ins = new AccessSales.ItemIn[](1);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.publishItems(planA, 1, ins);
        vm.stopPrank();
        vm.startPrank(bob);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.buyItem(planA, n, bob, 4e6, 10_000);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.buyPass(planA, AccessSales.Scope.SoFar, bob, 20e6, 10_000);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.subscribe(planA, PRICE, 10_000);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.giftMonths(planA, carol, 1, PRICE, 10_000);
        vm.stopPrank();
        (bool ok, uint8 reason) = sales.renewable(planA, alice);
        assertFalse(ok);
        assertEq(reason, sales.RENEW_PAUSED());
        vm.expectRevert(AccessSales.Paused.selector);
        sales.renew(planA, alice);
        // what keeps working
        assertTrue(_open(alice, n), "hasAccess");
        vm.prank(alice);
        sales.resume(planA, PRICE);
        vm.prank(alice);
        sales.setMaxPrice(planA, 9e6);
        _cancel(alice);
        vm.startPrank(founderA);
        sales.setSubscription(planA, 9e6);
        sales.setPassPrices(planA, 10e6, 0, 0);
        sales.setItem(planA, n, 5e6, 0);
        vm.stopPrank();
    }

    /// @dev "Pause 10 days across a window, unpause, renew succeeds."
    function test_aTenDayPauseAcrossTheWindowStillLetsTheSubscriberRenew() public {
        _subscribe(alice); // paid to day 30; the window is days 27 to 37
        vm.warp(_day(28));
        vm.prank(salesOwner);
        sales.pause();
        vm.warp(_day(38)); // the window closed on day 37, during the pause
        vm.prank(salesOwner);
        sales.unpause();
        _expectRenewWorks(bob, alice);
        assertEq(_paidUntil(alice), _day(68), "charged only from the renewal day: the pause days were not paid for");
    }

    function test_withoutThePauseTheSameDayIsTooLate() public {
        _subscribe(alice);
        vm.warp(_day(38));
        _expectRenewRefused(alice, AccessSales.TooLate.selector, sales.RENEW_TOO_LATE());
    }

    function test_theWindowAfterAPauseLastsSevenDaysFromTheUnpauseToTheSecond() public {
        _subscribe(alice);
        vm.warp(_day(28));
        vm.prank(salesOwner);
        sales.pause();
        vm.warp(_day(38));
        vm.prank(salesOwner);
        sales.unpause();
        uint256 snap = vm.snapshotState();
        vm.warp(_day(45));
        _expectRenewWorks(bob, alice);
        vm.revertToState(snap);
        vm.warp(_day(45) + 1);
        _expectRenewRefused(alice, AccessSales.TooLate.selector, sales.RENEW_TOO_LATE());
    }

    function test_aPauseNeverGivesAccessToAnEndedSubscriptionAndTheEarlyEdgeIsUnchanged() public {
        _subscribe(alice);
        vm.prank(salesOwner);
        sales.pause();
        vm.warp(_day(10));
        vm.prank(salesOwner);
        sales.unpause();
        assertTrue(_periodOpen(alice, 0));
        _expectRenewRefused(alice, AccessSales.TooEarly.selector, sales.RENEW_TOO_EARLY());
        vm.warp(_day(30));
        assertFalse(_periodOpen(alice, 0), "access still ends at paid_until");
    }

    /// @dev As the design words it: the late edge is the later of `paid_until + 7 days` and `unpausedAt + 7 days`, for every
    /// subscription, not only for those whose window the pause crossed. Pinned here so a change is a decision (see the
    /// report: a subscription that lapsed long before a pause can be renewed by a stranger for seven days after the unpause,
    /// but only while its owner left renewal on and the allowance and balance there).
    function test_theLateEdgeAfterAnUnpauseAppliesToEverySubscriptionAsDesigned() public {
        _subscribe(alice); // ended on day 30
        vm.warp(_day(100));
        vm.prank(salesOwner);
        sales.pause();
        vm.warp(_day(101));
        vm.prank(salesOwner);
        sales.unpause();
        _expectRenewWorks(bob, alice);
        assertEq(_paidUntil(alice), _day(131));
    }

    // ================================================== a contract as subscriber =======================================

    function test_aSubscriberThatReEntersFromItsOwnPaymentPaysOnceAndFindsEveryDoorLocked() public {
        SubscriberContract r = new SubscriberContract(sales, usd, planA);
        usd.mint(address(r), 100 * DOLLAR);
        usd.setHooked(address(r), true);
        r.subscribe();
        assertTrue(r.fired(), "the token did call the payer back");
        _assertAllRefused(r);
        assertEq(usd.balanceOf(address(r)), 100 * DOLLAR - PRICE, "one month, once");
        assertEq(_paidUntil(address(r)), _day(30));
        assertEq(sales.owedOf(planA), 7_600_000);
        // and a stranger's renewal pulls from the same contract, which is called back again
        r.arm();
        vm.warp(_day(28));
        _renew(bob, address(r));
        assertTrue(r.fired());
        _assertAllRefused(r);
        assertEq(usd.balanceOf(address(r)), 100 * DOLLAR - 2 * PRICE);
        assertEq(_paidUntil(address(r)), _day(60));
    }

    function test_aTokenThatCallsBackWhenTheDollarsLandFindsEveryDoorLocked() public {
        SubscriberContract r = new SubscriberContract(sales, usd, planA);
        usd.mint(address(r), 100 * DOLLAR);
        _subscribe(alice);
        usd.armCallback(address(sales), address(r), abi.encodeCall(SubscriberContract.go, ()));
        vm.warp(_day(28));
        _renew(bob, alice);
        assertTrue(usd.callbackFired(), "the token did call back");
        _assertAllRefused(r);
        assertEq(_paidUntil(alice), _day(60));
        assertEq(usd.balanceOf(address(sales)), 2 * PRICE, "one price, once");
    }

    function _assertAllRefused(SubscriberContract r) internal view {
        assertEq(r.attempts(), 8, "every door was tried");
        for (uint256 i; i < r.attempts(); ++i) {
            assertFalse(r.ok(i), "no call got in");
            assertEq(r.selector(i), AccessSales.Reentrancy.selector, "and each was refused by the lock");
        }
    }

    /// @dev For step 7: the gas of the subscription calls (warm, inside one test, so lower bounds; step 7 pins from cold calls).
    function test_logTheGasOfTheSubscriptionCallsForTheStepSevenPins() public {
        uint32 n = _publish(0, 0);
        uint256 g = gasleft();
        _subscribe(alice);
        emit log_named_uint("subscribe, first on a plan (warm)", g - gasleft());
        g = gasleft();
        _subscribe(bob);
        emit log_named_uint("subscribe, next one (warm)", g - gasleft());
        vm.warp(_day(28));
        g = gasleft();
        _renew(carol, alice);
        emit log_named_uint("renew (warm)", g - gasleft());
        g = gasleft();
        _gift(carol, dave, 6);
        emit log_named_uint("giftMonths, new recipient (warm)", g - gasleft());
        g = gasleft();
        _cancel(bob);
        emit log_named_uint("cancel (warm)", g - gasleft());
        bytes memory id = sales.itemId(planA, n);
        g = gasleft();
        assertTrue(sales.hasAccess(alice, id));
        emit log_named_uint("hasAccess via a subscription (warm)", g - gasleft());
        emit log_named_uint("AccessSales runtime code (bytes, limit 24576)", address(sales).code.length);
    }

    // ================================================== the whole machine against an oracle ============================

    /// @dev Sixteen random steps by one person and her helpers: sign up, renew, gift, cancel, resume, all at random times.
    /// An independent model of the rules (end = later of end and now, plus the months; the window; the year limit) must say
    /// yes and no exactly where the contract does, `renewable` must agree with `renew`, the end must never move back, and
    /// access must be exactly `end > now`.
    function testFuzz_theEndOfAccessFollowsTheModelAndNeverMovesBack(uint8[16] memory kinds, uint32[16] memory waits)
        public
    {
        uint256 end; // the model
        bool renewing;
        for (uint256 i; i < 16; ++i) {
            vm.warp(vm.getBlockTimestamp() + (waits[i] % (25 days)));
            uint256 now_ = vm.getBlockTimestamp();
            uint256 before = _paidUntil(alice);
            assertEq(before, end, "the contract holds what the model holds");
            uint8 kind = kinds[i] % 6;
            if (kind == 0) {
                uint256 base = end > now_ ? end : now_;
                bool allowed = base + 30 days <= now_ + 365 days;
                vm.prank(alice);
                try sales.subscribe(planA, PRICE, 10_000) {
                    assertTrue(allowed);
                    end = base + 30 days;
                    renewing = true;
                } catch {
                    assertFalse(allowed);
                }
            } else if (kind == 1) {
                bool allowed = end != 0 && renewing && now_ + 3 days >= end && now_ <= end + 7 days;
                (bool ok,) = sales.renewable(planA, alice);
                assertEq(ok, allowed, "renewable and the model agree");
                vm.prank(bob);
                try sales.renew(planA, alice) {
                    assertTrue(allowed);
                    end = (end > now_ ? end : now_) + 30 days;
                } catch {
                    assertFalse(allowed);
                }
            } else if (kind == 2) {
                uint8 months = uint8(1 + (kinds[i] / 6) % 12);
                uint256 base = end > now_ ? end : now_;
                bool allowed = base + uint256(months) * 30 days <= now_ + 365 days;
                vm.prank(bob);
                try sales.giftMonths(planA, alice, months, PRICE, 10_000) {
                    assertTrue(allowed);
                    end = base + uint256(months) * 30 days;
                } catch {
                    assertFalse(allowed);
                }
            } else if (kind == 3) {
                bool allowed = end != 0 && renewing;
                vm.prank(alice);
                try sales.cancel(planA) {
                    assertTrue(allowed);
                    renewing = false;
                } catch {
                    assertFalse(allowed);
                }
            } else if (kind == 4) {
                bool allowed = end > now_ && !renewing;
                vm.prank(alice);
                try sales.resume(planA, PRICE) {
                    assertTrue(allowed);
                    renewing = true;
                } catch {
                    assertFalse(allowed);
                }
            } else {
                // a plain read: access is exactly `end > now`
            }
            uint256 after_ = _paidUntil(alice);
            assertGe(after_, before, "the end never moves back");
            assertEq(after_, end);
            assertEq(_renewing(alice), renewing);
            assertEq(sales.hasAccess(alice, _id(planA, 0)), end > vm.getBlockTimestamp(), "access is exactly end > now");
        }
    }

    /// @dev Whatever is written, `hasAccess` never reverts and `why` agrees with it.
    function testFuzz_hasAccessNeverRevertsWithSubscriptionsAround(bytes memory id, address who, uint8 months) public {
        _gift(bob, alice, uint8(1 + months % 12));
        _subscribe(carol);
        vm.warp(_day(10));
        assertEq(sales.hasAccess(who, id), sales.why(who, id) != 0);
        bytes memory real = abi.encodePacked(planA, uint32(months));
        assertEq(sales.hasAccess(alice, real), sales.why(alice, real) != 0);
    }
}

/// @notice A crowd that signs up, renews, gifts, cancels and resumes in any order, while the price moves, people wait and the
/// plan's earnings are claimed and swept. It keeps its own count of every dollar in and out (from the contract's `splitOf`)
/// and the last end it saw for each person.
contract SubscriptionHandler is Test {
    AccessSales public sales;
    QuoteToken public usd;
    bytes32 public plan;
    Treasury public pot;
    address public runner;
    address[3] public people;

    uint256 public dollarsIn;
    uint256 public dollarsOut;
    uint256 public strayIn;
    uint256 public creatorIn;
    uint256 public claimed;
    uint256[3] public poolIn;
    uint256[3] public swept;
    uint256 public regressions;
    uint256 public pulls;
    uint256 public claims;
    uint64[3] public lastEnd;

    constructor(
        AccessSales sales_,
        QuoteToken usd_,
        bytes32 plan_,
        Treasury pot_,
        address runner_,
        address[3] memory p
    ) {
        (sales, usd, plan, pot, runner, people) = (sales_, usd_, plan_, pot_, runner_, p);
        vm.prank(runner_);
        sales_.setSubscription(plan_, 8e6);
    }

    function _check() internal {
        for (uint256 i; i < 3; ++i) {
            (uint64 end,,) = sales.subscriptionOf(plan, people[i]);
            if (end < lastEnd[i]) ++regressions;
            lastEnd[i] = end;
        }
    }

    function _took(uint256 amount) internal {
        (uint256 creator, uint256 platform, uint256 key, uint256 store) = sales.splitOf(amount);
        dollarsIn += amount;
        creatorIn += creator;
        poolIn[0] += platform;
        poolIn[1] += key;
        poolIn[2] += store;
        ++pulls;
    }

    function subscribe(uint256 who) external {
        address from = people[who % 3];
        (uint64 price,,) = sales.effectivePrice(plan);
        usd.mint(from, price);
        vm.prank(from);
        usd.approve(address(sales), price);
        vm.prank(from);
        try sales.subscribe(plan, price, 10_000) {
            _took(price);
        } catch {}
        _check();
    }

    function gift(uint256 payer, uint256 to, uint8 months) external {
        address from = people[payer % 3];
        months = uint8(bound(months, 1, 12));
        (uint64 price,,) = sales.effectivePrice(plan);
        usd.mint(from, uint256(price) * months);
        vm.prank(from);
        usd.approve(address(sales), uint256(price) * months);
        vm.prank(from);
        try sales.giftMonths(plan, people[to % 3], months, price, 10_000) {
            _took(uint256(price) * months);
        } catch {}
        _check();
    }

    function renew(uint256 by, uint256 who) external {
        address subscriber = people[who % 3];
        (uint64 price,,) = sales.effectivePrice(plan);
        usd.mint(subscriber, price);
        vm.prank(subscriber);
        usd.approve(address(sales), price);
        vm.prank(people[by % 3]);
        try sales.renew(plan, subscriber) {
            _took(price);
        } catch {}
        _check();
    }

    function cancel(uint256 who) external {
        vm.prank(people[who % 3]);
        try sales.cancel(plan) {} catch {}
        _check();
    }

    function resume(uint256 who, uint64 max) external {
        vm.prank(people[who % 3]);
        try sales.resume(plan, max) {} catch {}
        _check();
    }

    function setPrice(uint64 price) external {
        price = uint64(bound(price, 0, 12e6));
        if (price != 0 && price < sales.MIN_PRICE()) price = sales.MIN_PRICE();
        vm.prank(runner);
        try sales.setSubscription(plan, price) {} catch {}
    }

    function claim() external {
        try sales.claim(plan) returns (uint256 paid) {
            dollarsOut += paid;
            claimed += paid;
            ++claims;
        } catch {}
    }

    function sweep(uint256 b) external {
        b %= 3;
        try sales.sweep(AccessSales.Bucket(uint8(b))) returns (uint256 paid) {
            dollarsOut += paid;
            swept[b] += paid;
        } catch {}
    }

    function stray(uint256 amount) external {
        amount = bound(amount, 0, 3 * 1e6);
        usd.mint(address(sales), amount);
        strayIn += amount;
    }

    function wait(uint256 secs) external {
        secs = bound(secs, 0, 12 days);
        vm.warp(vm.getBlockTimestamp() + secs);
        vm.prank(runner);
        try pot.checkIn(bytes32(0)) {} catch {}
        _check();
    }
}

contract AccessSalesSubscriptionInvariantTest is AccessSalesFixture {
    SubscriptionHandler internal handler;
    AccessSales internal target;

    function setUp() public override {
        super.setUp();
        target = _deploySales(
            ILauncherPlans(address(launcher)),
            access,
            AccessSales.Split(500, 200, 300),
            AccessSales.Sinks(makeAddr("platformSink"), address(new EmptySink()), address(new EmptySink()))
        );
        _back(treasuryA, bob, 100e6);
        handler = new SubscriptionHandler(target, usd, planA, treasuryA, founderA, [alice, bob, carol]);
        targetContract(address(handler));
        bytes4[] memory selectors = new bytes4[](10);
        selectors[0] = SubscriptionHandler.subscribe.selector;
        selectors[1] = SubscriptionHandler.gift.selector;
        selectors[2] = SubscriptionHandler.renew.selector;
        selectors[3] = SubscriptionHandler.cancel.selector;
        selectors[4] = SubscriptionHandler.resume.selector;
        selectors[5] = SubscriptionHandler.setPrice.selector;
        selectors[6] = SubscriptionHandler.claim.selector;
        selectors[7] = SubscriptionHandler.sweep.selector;
        selectors[8] = SubscriptionHandler.stray.selector;
        selectors[9] = SubscriptionHandler.wait.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: selectors}));
    }

    function _owedAndHeld() internal view returns (uint256) {
        return target.owedOf(planA) + target.poolOf(AccessSales.Bucket.Platform) + target.poolOf(AccessSales.Bucket.Key)
            + target.poolOf(AccessSales.Bucket.Storage);
    }

    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_theBalanceIsAtLeastEverythingOwedAndHeld() public view {
        assertGe(usd.balanceOf(address(target)), _owedAndHeld());
    }

    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_everyDollarIsAccountedFor() public view {
        assertEq(
            usd.balanceOf(address(target)),
            handler.dollarsIn() + handler.strayIn() - handler.dollarsOut(),
            "balance = pulled + stray - claimed - swept"
        );
        assertEq(_owedAndHeld() + handler.strayIn(), usd.balanceOf(address(target)));
    }

    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_owedAndTheBucketsMatchTheSplitOfEverythingPulled() public view {
        assertEq(target.owedOf(planA), handler.creatorIn() - handler.claimed());
        assertEq(target.poolOf(AccessSales.Bucket.Platform), handler.poolIn(0) - handler.swept(0));
        assertEq(target.poolOf(AccessSales.Bucket.Key), handler.poolIn(1) - handler.swept(1));
        assertEq(target.poolOf(AccessSales.Bucket.Storage), handler.poolIn(2) - handler.swept(2));
    }

    /// forge-config: default.invariant.runs = 100
    /// forge-config: default.invariant.depth = 200
    function invariant_nobodysEndOfAccessEverMovesBack() public view {
        assertEq(handler.regressions(), 0);
    }

    function afterInvariant() public {
        emit log_named_uint("pulls in this run (sign-ups, renewals and gifts)", handler.pulls());
        emit log_named_uint("claims in this run", handler.claims());
    }
}
