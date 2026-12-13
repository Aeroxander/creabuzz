// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {ILauncherPlans} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {AccessSalesFixture, _lock, _list} from "./AccessSalesFixture.sol";
import {AccessSalesAbiReader} from "./AccessSalesAbiReader.sol";
import {EmptySink} from "./AccessSalesMoney.t.sol";

/// @notice A contract that tries to buy a pass from inside the dollar's call-back, while AccessSales is in the middle of a
/// buy, and records how it ended.
contract PassReenterer {
    AccessSales public sales;
    bytes32 public plan;
    bool public fired;
    bool public ok;
    bytes4 public selector;

    constructor(AccessSales sales_, bytes32 plan_, QuoteToken usd_) {
        sales = sales_;
        plan = plan_;
        usd_.approve(address(sales_), type(uint256).max);
    }

    function go() external {
        if (fired) return;
        fired = true;
        (bool success, bytes memory ret) = address(sales)
            .call(
                abi.encodeCall(
                    sales.buyPass, (plan, AccessSales.Scope.Forever, address(this), type(uint256).max, 10_000)
                )
            );
        ok = success;
        selector = ret.length >= 4 ? bytes4(ret) : bytes4(0);
    }
}

/// @notice Step 4 of docs/next-version/ACCESS-AND-PAYMENTS.md: passes and gifts. The three scopes and what each reaches (by
/// time, for posts and for periods), the second either side of every boundary, the rule that decides when buying again is
/// allowed, gifts to `to`, the pass rows of the access rule, and the proof that nothing moves access or gives money back.
contract AccessSalesPassTest is AccessSalesFixture, AccessSalesAbiReader {
    uint256 internal constant DOLLAR = 1e6;
    uint64 internal constant YEAR = 365 days;
    AccessSales.Scope internal constant SO_FAR = AccessSales.Scope.SoFar;
    AccessSales.Scope internal constant PLUS_YEAR = AccessSales.Scope.SoFarPlusYear;
    AccessSales.Scope internal constant FOREVER = AccessSales.Scope.Forever;
    uint8 internal constant PASS = 3;

    event PassBought(
        bytes32 indexed plan,
        address indexed to,
        address indexed payer,
        AccessSales.Scope scope,
        uint256 price,
        uint64 boughtAt
    );
    event PassPricesSet(bytes32 indexed plan, uint64 soFar, uint64 soFarPlusYear, uint64 forever);

    // ---- helpers

    /// @dev Every pass at its own price: 20, 40 and 80 dollars, the examples of section 1.
    function _offerAll() internal {
        _prices(20 * uint64(DOLLAR), 40 * uint64(DOLLAR), 80 * uint64(DOLLAR));
    }

    function _prices(uint64 soFar, uint64 year, uint64 forever) internal {
        vm.prank(founderA);
        sales.setPassPrices(planA, soFar, year, forever);
    }

    function _rich(address who) internal {
        usd.mint(who, 1_000_000 * DOLLAR);
        vm.prank(who);
        usd.approve(address(sales), type(uint256).max);
    }

    function _buyPass(address payer, AccessSales.Scope scope, address to) internal {
        vm.prank(payer);
        sales.buyPass(planA, scope, to, type(uint256).max, 10_000);
    }

    function _tryBuyPass(address payer, AccessSales.Scope scope, address to, bytes4 refusal) internal {
        uint256 before = usd.balanceOf(payer);
        (uint64 a, uint64 b, uint64 c) = sales.passOf(planA, to);
        vm.prank(payer);
        vm.expectRevert(refusal);
        sales.buyPass(planA, scope, to, type(uint256).max, 10_000);
        assertEq(usd.balanceOf(payer), before, "nothing was taken");
        (uint64 a2, uint64 b2, uint64 c2) = sales.passOf(planA, to);
        assertTrue(a == a2 && b == b2 && c == c2, "the pass did not move");
    }

    /// @dev Warp to `t`, then let the runner put an item up.
    function _publishAt(uint256 t, uint64 price, uint8 flags) internal returns (uint32 n) {
        vm.warp(t);
        n = _publish(price, flags);
    }

    function _open(address who, uint32 item) internal view returns (bool) {
        return sales.hasAccess(who, sales.itemId(planA, item));
    }

    function _periodOpen(address who, uint32 period) internal view returns (bool) {
        return sales.hasAccess(who, _id(planA, period));
    }

    function _start(uint32 period) internal pure returns (uint256) {
        return T0 + uint256(period) * MONTH;
    }

    function _now() internal view returns (uint256) {
        return vm.getBlockTimestamp();
    }

    // ================================================== prices =========================================================

    function test_passPricesStartAtZeroSoNothingIsOfferedAndABuyTakesNothing() public {
        _rich(alice);
        _publish(0, 0);
        (uint64 a, uint64 b, uint64 c) = sales.passPricesOf(planA);
        assertTrue(a == 0 && b == 0 && c == 0);
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.NotOffered.selector);
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.NotOffered.selector);
        _tryBuyPass(alice, FOREVER, alice, AccessSales.NotOffered.selector);
    }

    function test_theRunnerSetsThePricesAndEachScopeIsOfferedOnItsOwn() public {
        _rich(alice);
        _publish(0, 0);
        vm.expectEmit(true, false, false, true, address(sales));
        emit PassPricesSet(planA, 20e6, 0, 80e6);
        _prices(20e6, 0, 80e6);
        (uint64 a, uint64 b, uint64 c) = sales.passPricesOf(planA);
        assertEq(a, 20e6);
        assertEq(b, 0);
        assertEq(c, 80e6);
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.NotOffered.selector);
        _buyPass(alice, SO_FAR, alice);
        _buyPass(alice, FOREVER, alice);
        assertEq(usd.balanceOf(address(sales)), 100e6);
    }

    function test_priceBoundsHoldForEachPassAndNobodyButTheRunnerSetsThem() public {
        uint64 lo = sales.MIN_PRICE(); // read first: a call inside the arguments would use up `expectRevert`
        uint64 hi = sales.MAX_PRICE();
        vm.startPrank(founderA);
        sales.setPassPrices(planA, 0, 0, 0); // switching everything off is allowed
        sales.setPassPrices(planA, lo, lo, hi);
        vm.expectRevert(AccessSales.PriceTooLow.selector);
        sales.setPassPrices(planA, lo - 1, 0, 0);
        vm.expectRevert(AccessSales.PriceTooLow.selector);
        sales.setPassPrices(planA, 0, lo - 1, 0);
        vm.expectRevert(AccessSales.PriceTooLow.selector);
        sales.setPassPrices(planA, 0, 0, 1);
        vm.expectRevert(AccessSales.PriceTooHigh.selector);
        sales.setPassPrices(planA, hi + 1, 0, 0);
        vm.expectRevert(AccessSales.PriceTooHigh.selector);
        sales.setPassPrices(planA, 0, hi + 1, 0);
        vm.expectRevert(AccessSales.PriceTooHigh.selector);
        sales.setPassPrices(planA, 0, 0, hi + 1);
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setPassPrices(planA, 1e6, 1e6, 1e6);
        vm.prank(founderB);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setPassPrices(planA, 1e6, 1e6, 1e6); // the runner of another plan
        vm.prank(founderA);
        vm.expectRevert(AccessSales.UnknownPlan.selector);
        sales.setPassPrices(bytes32(uint256(1)), 1e6, 1e6, 1e6);
    }

    function test_theNewRunnerSetsThePricesAfterAHandOver() public {
        address next = makeAddr("next runner");
        vm.prank(founderA);
        treasuryA.handOver(next, false);
        vm.prank(next);
        treasuryA.takeSeat();
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setPassPrices(planA, 1e6, 1e6, 1e6);
        vm.prank(next);
        sales.setPassPrices(planA, 1e6, 1e6, 1e6);
    }

    /// @dev A pass is bought at the price in force at that second; a later change of price, or switching the scope off,
    /// changes nothing for the holder.
    function test_aPriceThatMovesNeverTouchesAPassAlreadyBought() public {
        _rich(alice);
        uint32 n = _publish(0, 0);
        _offerAll();
        _buyPass(alice, SO_FAR, alice);
        _prices(0, 0, 0);
        assertTrue(_open(alice, n), "the scope is off for new buyers; the holder keeps it");
        _prices(1000e6, 1000e6, 1000e6);
        assertTrue(_open(alice, n));
        (uint64 got,,) = sales.passOf(planA, alice);
        assertEq(got, T0);
    }

    // ================================================== buying: money and gifts ========================================

    function test_aPassBuyTakesTheOneAdvertisedPriceAndWritesTheFourPartsDown() public {
        _rich(alice);
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _offerAll();
        uint256 before = usd.balanceOf(alice);
        vm.recordLogs();
        vm.expectEmit(true, true, true, true, address(sales));
        emit PassBought(planA, alice, alice, SO_FAR, 20e6, uint64(T0));
        _buyPass(alice, SO_FAR, alice);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 transfers;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(usd) && logs[i].topics[0] == keccak256("Transfer(address,address,uint256)"))
            {
                ++transfers;
            }
        }
        assertEq(transfers, 1, "one pull, nobody paid out");
        assertEq(before - usd.balanceOf(alice), 20e6);
        assertEq(sales.owedOf(planA), 19e6, "the creator side at launch is 95%");
        assertEq(sales.poolOf(AccessSales.Bucket.Platform), 1e6);
        assertEq(usd.balanceOf(address(sales)), 20e6);
        assertTrue(_open(alice, n));
        assertEq(sales.why(alice, sales.itemId(planA, n)), PASS);
        (uint64 a, uint64 b, uint64 c) = sales.passOf(planA, alice);
        assertEq(a, T0);
        assertEq(b, 0);
        assertEq(c, 0);
    }

    function test_theThreeScopesPayTheirOwnPriceAndWriteTheirOwnTime() public {
        _rich(alice);
        _publish(0, 0);
        _offerAll();
        _buyPass(alice, SO_FAR, alice);
        vm.warp(T0 + 1);
        _buyPass(alice, PLUS_YEAR, alice);
        vm.warp(T0 + 2);
        _buyPass(alice, FOREVER, alice);
        (uint64 a, uint64 b, uint64 c) = sales.passOf(planA, alice);
        assertEq(a, T0);
        assertEq(b, T0 + 1);
        assertEq(c, T0 + 2);
        assertEq(usd.balanceOf(address(sales)), 140e6, "20 + 40 + 80");
        assertEq(sales.owedOf(planA), 133e6);
    }

    function test_aGiftGivesTheRecipientTheItemsAndNotThePayer() public {
        _rich(alice);
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _offerAll();
        vm.expectEmit(true, true, true, true, address(sales));
        emit PassBought(planA, bob, alice, SO_FAR, 20e6, uint64(T0));
        _buyPass(alice, SO_FAR, bob);
        assertTrue(_open(bob, n), "the recipient opens it");
        assertFalse(_open(alice, n), "the payer does not");
        (uint64 a,,) = sales.passOf(planA, alice);
        assertEq(a, 0, "nothing is written for the payer");
        (a,,) = sales.passOf(planA, bob);
        assertEq(a, T0);
        assertEq(usd.balanceOf(alice), 1_000_000 * DOLLAR - 20e6, "the payer paid");
        assertEq(usd.balanceOf(bob), 0);
    }

    function test_aGiftOfForeverGivesTheRecipientEveryFuturePostToo() public {
        _rich(alice);
        _offerAll();
        _buyPass(alice, FOREVER, bob);
        uint32 n = _publishAt(T0 + 5 * YEAR, 0, 0);
        assertTrue(_open(bob, n));
        assertFalse(_open(alice, n));
    }

    function test_aGiftToTheZeroAddressIsRefusedAndTakesNothing() public {
        _rich(alice);
        _publish(0, 0);
        _offerAll();
        vm.prank(alice);
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.buyPass(planA, SO_FAR, address(0), type(uint256).max, 10_000);
        assertEq(usd.balanceOf(alice), 1_000_000 * DOLLAR);
    }

    /// @dev The recipient bought it first (a front-run) or was gifted it twice: the second gift reverts and the payer loses
    /// only the failed transaction's fee.
    function test_aGiftThatArrivesSecondIsRefusedAndTheSecondPayerLosesNothing() public {
        _rich(alice);
        _rich(carol);
        _publish(0, 0);
        _offerAll();
        _buyPass(alice, FOREVER, bob);
        _tryBuyPass(carol, FOREVER, bob, AccessSales.AlreadyOwned.selector);
        _tryBuyPass(carol, SO_FAR, bob, AccessSales.AlreadyOwned.selector);
        _tryBuyPass(carol, PLUS_YEAR, bob, AccessSales.AlreadyOwned.selector);
    }

    function test_aGiftToAContractThatCannotSignIsLostForGoodAndTheContractDoesNotBlockIt() public {
        _rich(alice);
        uint32 n = _publish(0, 0);
        _offerAll();
        _buyPass(alice, SO_FAR, address(sales)); // the design (3.5): the app warns, the contract cannot tell
        assertTrue(_open(address(sales), n), "the pass is bound to the address, nobody can use or move it");
        assertFalse(_open(alice, n));
    }

    function test_theCeilingsHoldToTheUnitAndAPriceThatMovedAfterTheScreenTakesNothing() public {
        _rich(alice);
        _publish(0, 0);
        _offerAll();
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.buyPass(planA, SO_FAR, alice, 20e6 - 1, 10_000);
        vm.stopPrank();
        assertEq(usd.balanceOf(alice), 1_000_000 * DOLLAR);
        vm.prank(alice);
        sales.buyPass(planA, SO_FAR, alice, 20e6, 10_000); // exactly the price passes
        // The creator raised the price after the screen was drawn: the old ceiling no longer buys.
        _prices(20e6, 50e6, 80e6);
        _tryBuyPassCeiling(PLUS_YEAR, 40e6);
        // A price that fell is paid at the lower price, not at the ceiling.
        _prices(20e6, 30e6, 80e6);
        uint256 before = usd.balanceOf(alice);
        vm.prank(alice);
        sales.buyPass(planA, PLUS_YEAR, alice, 40e6, 10_000);
        assertEq(before - usd.balanceOf(alice), 30e6);
    }

    function _tryBuyPassCeiling(AccessSales.Scope scope, uint256 maxPrice) internal {
        uint256 before = usd.balanceOf(alice);
        vm.prank(alice);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.buyPass(planA, scope, alice, maxPrice, 10_000);
        assertEq(usd.balanceOf(alice), before);
    }

    function test_theCutCeilingCountsAllThreePartsOnThePassPath() public {
        AccessSales target = _deploySales(
            ILauncherPlans(address(launcher)),
            access,
            AccessSales.Split(500, 200, 300),
            AccessSales.Sinks(makeAddr("platformSink"), address(new EmptySink()), address(new EmptySink()))
        );
        vm.startPrank(founderA);
        target.publishItem(planA, 0, 0, 0, _lock(planA, 0), _list(planA, 0));
        target.setPassPrices(planA, 20e6, 0, 0);
        vm.stopPrank();
        usd.mint(alice, 20e6);
        vm.startPrank(alice);
        usd.approve(address(target), 20e6);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        target.buyPass(planA, SO_FAR, alice, 20e6, 999);
        target.buyPass(planA, SO_FAR, alice, 20e6, 1000);
        vm.stopPrank();
        assertEq(target.owedOf(planA), 18e6, "the target split: creator 90%");
        assertEq(target.poolOf(AccessSales.Bucket.Platform), 1e6);
        assertEq(target.poolOf(AccessSales.Bucket.Key), 400_000);
        assertEq(target.poolOf(AccessSales.Bucket.Storage), 600_000);
    }

    function test_aBuyerWithTooFewDollarsOrTooLittleAllowanceIsToldWhichAndNothingMoves() public {
        _publish(0, 0);
        _offerAll();
        usd.mint(alice, 19e6);
        vm.prank(alice);
        usd.approve(address(sales), 20e6);
        vm.prank(alice);
        vm.expectRevert(AccessSales.BalanceTooLow.selector);
        sales.buyPass(planA, SO_FAR, alice, type(uint256).max, 10_000);
        usd.mint(alice, 1e6);
        vm.prank(alice);
        usd.approve(address(sales), 20e6 - 1);
        vm.prank(alice);
        vm.expectRevert(AccessSales.AllowanceTooLow.selector);
        sales.buyPass(planA, SO_FAR, alice, type(uint256).max, 10_000);
        (uint64 a,,) = sales.passOf(planA, alice);
        assertEq(a, 0);
    }

    function test_aDollarThatKeepsAFeeIsRefusedOnThePassPathAndNothingIsTaken() public {
        _rich(alice);
        _publish(0, 0);
        _offerAll();
        usd.setFees(100, 0);
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.TokenMisbehaved.selector);
        assertEq(sales.owedOf(planA), 0);
    }

    function test_aPassBuyReEnteredFromTheDollarsCallBackFindsTheDoorLocked() public {
        _rich(alice);
        _publish(0, 0);
        _offerAll();
        PassReenterer r = new PassReenterer(sales, planA, usd);
        usd.mint(address(r), 200e6);
        usd.armCallback(address(sales), address(r), abi.encodeCall(PassReenterer.go, ()));
        _buyPass(alice, SO_FAR, alice);
        assertTrue(r.fired(), "the dollar did call back");
        assertFalse(r.ok(), "the inner buy got nowhere");
        assertEq(r.selector(), AccessSales.Reentrancy.selector);
        (,, uint64 c) = sales.passOf(planA, address(r));
        assertEq(c, 0, "the intruder holds nothing");
        assertEq(usd.balanceOf(address(r)), 200e6, "and paid nothing");
        assertEq(usd.balanceOf(address(sales)), 20e6, "one price taken, once");
    }

    function test_aPassBuyIsRefusedForAnUnknownPlan() public {
        _rich(alice);
        vm.prank(alice);
        vm.expectRevert(AccessSales.UnknownPlan.selector);
        sales.buyPass(bytes32(uint256(7)), SO_FAR, alice, type(uint256).max, 10_000);
    }

    /// @dev Both buy functions use one split: whatever the price, the four parts add up to it and the creator gets the dust.
    function testFuzz_aPassBuyWritesDownPartsThatAddUpToThePriceAndTheCreatorGetsTheDust(uint64 raw, uint8 which)
        public
    {
        uint64 price = uint64(bound(raw, sales.MIN_PRICE(), sales.MAX_PRICE()));
        AccessSales.Scope scope = AccessSales.Scope(uint8(bound(which, 0, 2)));
        AccessSales target = _deploySales(
            ILauncherPlans(address(launcher)),
            access,
            AccessSales.Split(500, 200, 300),
            AccessSales.Sinks(makeAddr("platformSink"), address(new EmptySink()), address(new EmptySink()))
        );
        vm.startPrank(founderA);
        target.publishItem(planA, 0, 0, 0, _lock(planA, 0), _list(planA, 0));
        target.setPassPrices(
            planA, scope == SO_FAR ? price : 0, scope == PLUS_YEAR ? price : 0, scope == FOREVER ? price : 0
        );
        vm.stopPrank();
        usd.mint(alice, price);
        vm.startPrank(alice);
        usd.approve(address(target), price);
        target.buyPass(planA, scope, alice, price, 1000);
        vm.stopPrank();
        (uint256 creator, uint256 platform, uint256 key, uint256 store) = target.splitOf(price);
        assertEq(creator + platform + key + store, price);
        assertEq(platform, uint256(price) * 500 / 10_000, "rounded down, never up");
        assertEq(target.owedOf(planA), creator);
        assertEq(target.poolOf(AccessSales.Bucket.Platform), platform);
        assertEq(target.poolOf(AccessSales.Bucket.Key), key);
        assertEq(target.poolOf(AccessSales.Bucket.Storage), store);
        assertEq(usd.balanceOf(address(target)), price);
    }

    // ================================================== "so far": the boundary, one second either side ==================

    /// @dev Item published one second before the buy, in the same second, one second after: the first two are in the pass,
    /// the third is not. Changing `<=` to `<` in the coverage rule fails the middle one.
    function test_soFarReachesTheSameSecondAndNotTheNextOne() public {
        _rich(alice);
        _offerAll();
        uint32 before_ = _publishAt(T0, 0, 0);
        uint32 sameSecondBefore = _publishAt(T0 + 100, 0, 0);
        _buyPass(alice, SO_FAR, alice); // at T0 + 100
        uint32 sameSecondAfter = _publish(0, 0); // published after the buy, in the same block second
        uint32 oneAfter = _publishAt(T0 + 101, 0, 0);
        assertTrue(_open(alice, before_), "before the buy");
        assertTrue(_open(alice, sameSecondBefore), "published in the buy's second, before it");
        assertTrue(
            _open(alice, sameSecondAfter), "published in the buy's second, after it: the same second favours the buyer"
        );
        assertFalse(_open(alice, oneAfter), "one second later is not covered");
        vm.warp(T0 + 100 + 10 * YEAR);
        assertFalse(_open(alice, oneAfter), "and never will be");
        assertTrue(_open(alice, sameSecondAfter));
    }

    /// @dev An oracle that does not read the contract: item `i` is open exactly when it was published at or before the buy.
    function testFuzz_soFarOpensExactlyThePostsPublishedAtOrBeforeTheBuy(
        uint8 g0,
        uint8 g1,
        uint8 g2,
        uint8 g3,
        uint8 g4,
        uint8 offset
    ) public {
        _rich(alice);
        _offerAll();
        uint256[5] memory times;
        uint8[5] memory gaps = [g0, g1, g2, g3, g4];
        uint256 t = T0;
        for (uint256 i; i < 5; ++i) {
            t += bound(gaps[i], 0, 3);
            times[i] = t;
        }
        uint256 buyAt = bound(offset, 0, 20) + T0;
        bool bought;
        for (uint256 i; i < 5; ++i) {
            if (!bought && times[i] > buyAt) {
                vm.warp(buyAt);
                if (i == 0) _publish(0, 0); // the pass needs at least one post to be worth buying
                _buyPass(alice, SO_FAR, alice);
                bought = true;
            }
            _publishAt(times[i], 0, 0);
        }
        if (!bought) {
            vm.warp(buyAt > times[4] ? buyAt : times[4]);
            _buyPass(alice, SO_FAR, alice);
            buyAt = _now();
        }
        uint256 offset0 = sales.itemCount(planA) - 5; // an item put up before the five, when there is one
        for (uint256 i; i < 5; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            assertEq(_open(alice, uint32(offset0 + i)), times[i] <= buyAt, "open iff published at or before the buy");
        }
    }

    // ================================================== "so far plus the next 12 months": both edges ====================

    function test_theYearReachesTheLastSecondOfTheWindowAndNotTheNext() public {
        _rich(alice);
        _offerAll();
        uint32 before_ = _publishAt(T0 + 10, 0, 0);
        vm.warp(T0 + 100);
        _buyPass(alice, PLUS_YEAR, alice);
        uint32 justInside = _publishAt(T0 + 100 + YEAR, 0, 0);
        uint32 justOutside = _publishAt(T0 + 100 + YEAR + 1, 0, 0);
        assertTrue(_open(alice, before_), "before the buy");
        assertTrue(_open(alice, justInside), "published 365 days after the buy, to the second");
        assertFalse(_open(alice, justOutside), "one second past the window");
    }

    function test_theYearPassReachesPostsMadeInsideTheWindowThatWereMadeAfterTheBuy() public {
        _rich(alice);
        _offerAll();
        _publishAt(T0, 0, 0);
        _buyPass(alice, PLUS_YEAR, alice);
        uint32 soon = _publishAt(T0 + 1, 0, 0);
        uint32 mid = _publishAt(T0 + YEAR / 2, 0, 0);
        uint32 edgeMinus = _publishAt(T0 + YEAR - 1, 0, 0);
        assertTrue(_open(alice, soon) && _open(alice, mid) && _open(alice, edgeMinus));
    }

    function testFuzz_theYearOpensExactlyThePostsPublishedUpToTheBuyPlus365Days(uint8 g0, uint8 g1, uint8 g2, uint8 g3)
        public
    {
        _rich(alice);
        _offerAll();
        _buyPass(alice, PLUS_YEAR, alice); // at T0, with no posts at all: the year reaches ones not made yet
        uint256 t = T0 + YEAR - 4;
        uint256[4] memory times;
        uint8[4] memory gaps = [g0, g1, g2, g3];
        for (uint256 i; i < 4; ++i) {
            t += bound(gaps[i], 0, 2);
            times[i] = t;
            _publishAt(t, 0, 0);
        }
        for (uint256 i; i < 4; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            assertEq(_open(alice, uint32(i)), times[i] <= T0 + YEAR, "open iff published within 365 days of the buy");
        }
    }

    function test_aYearPassBoughtBeforeAnyPostStillReachesTheFirstPostsOfTheYear() public {
        _rich(alice);
        _offerAll();
        _buyPass(alice, PLUS_YEAR, alice); // no posts yet: allowed, it reaches the future
        uint32 n = _publishAt(T0 + 30 days, 0, 0);
        assertTrue(_open(alice, n));
    }

    // ================================================== forever =========================================================

    function test_foreverOpensEveryPostNowAndInFutureButNoPostThatDoesNotExist() public {
        _rich(alice);
        _offerAll();
        uint32 n = _publish(0, 0);
        _buyPass(alice, FOREVER, alice);
        uint32 later = _publishAt(T0 + 100 * YEAR, 0, 0);
        assertTrue(_open(alice, n) && _open(alice, later));
        assertFalse(_open(alice, later + 1), "an item that is not published is closed to everyone");
        assertFalse(sales.hasAccess(alice, sales.itemId(planB, 0)), "another plan's items");
        assertFalse(_open(bob, n), "another address");
    }

    // ================================================== periods ========================================================

    function test_aPassOpensAPeriodOnceItHasStartedAndNeverBefore() public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        _buyPass(alice, FOREVER, alice);
        assertTrue(_periodOpen(alice, 0));
        assertFalse(_periodOpen(alice, 1), "period 1 has not started");
        vm.warp(_start(1) - 1);
        assertFalse(_periodOpen(alice, 1), "one second before it starts");
        vm.warp(_start(1));
        assertTrue(_periodOpen(alice, 1), "the second it starts");
        assertEq(_why(alice, planA, 1), PASS);
        assertFalse(_periodOpen(alice, 500), "a period far ahead is closed even to a holder of forever");
        assertFalse(_periodOpen(alice, ITEM_BIT - 1), "the largest period number");
        assertFalse(_periodOpen(bob, 0), "someone with no pass");
    }

    /// @dev "So far" reaches a period that started at or before the buy. Bought one second before period 3 starts: period 2
    /// is in the pass and period 3 never is. Bought in the very second period 3 starts: it is in.
    function test_soFarReachesAPeriodThatStartedInTheBuysSecondAndNotTheNextSecond() public {
        _rich(alice);
        _rich(bob);
        _offerAll();
        _publish(0, 0);
        vm.warp(_start(3) - 1);
        _buyPass(alice, SO_FAR, alice);
        vm.warp(_start(3));
        _buyPass(bob, SO_FAR, bob);
        vm.warp(_start(6));
        assertTrue(_periodOpen(alice, 2), "started before the buy");
        assertFalse(_periodOpen(alice, 3), "started one second after the buy");
        assertFalse(_periodOpen(alice, 5));
        assertTrue(_periodOpen(bob, 3), "started in the buy's second");
        assertFalse(_periodOpen(bob, 4));
        assertEq(_why(alice, planA, 2), PASS);
    }

    function test_theYearReachesAPeriodThatStartsOnTheLastSecondOfTheWindowAndNotTheNextSecond() public {
        _rich(alice);
        _offerAll();
        // Period 13 starts at T0 + 390 days. Bought at T0 + 25 days, the window ends at T0 + 390 days, to the second.
        vm.warp(_start(13) - YEAR);
        _buyPass(alice, PLUS_YEAR, alice);
        vm.warp(_start(20));
        assertTrue(_periodOpen(alice, 13), "starts exactly 365 days after the buy");
        assertFalse(_periodOpen(alice, 14), "starts 30 days later");
    }

    function test_theYearDoesNotReachAPeriodThatStartsOneSecondPastTheWindow() public {
        _rich(alice);
        _offerAll();
        vm.warp(_start(13) - YEAR - 1);
        _buyPass(alice, PLUS_YEAR, alice);
        vm.warp(_start(20));
        assertTrue(_periodOpen(alice, 12));
        assertFalse(_periodOpen(alice, 13), "starts 365 days and one second after the buy");
    }

    function testFuzz_aPassOpensExactlyThePeriodsThatStartedAtOrBeforeTheBuy(uint8 offset, bool forPlusYear) public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        uint256 buyAt = forPlusYear ? _start(13) - YEAR + bound(offset, 0, 6) - 3 : _start(5) + bound(offset, 0, 6) - 3;
        vm.warp(buyAt);
        _buyPass(alice, forPlusYear ? PLUS_YEAR : SO_FAR, alice);
        vm.warp(_start(40));
        uint256 reach = forPlusYear ? buyAt + YEAR : buyAt;
        for (uint32 p; p < 30; ++p) {
            assertEq(_periodOpen(alice, p), _start(p) <= reach, "open iff the period started within the pass's reach");
        }
    }

    function test_aPassOpensPeriodsWhetherOrNotBackersGetThemFree() public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        _buyPass(alice, FOREVER, alice);
        vm.prank(founderA);
        sales.setPeriodBackersFree(planA, false);
        assertTrue(_periodOpen(alice, 0), "a customer is not a backer: the backers' switch does not touch a pass");
    }

    function test_thePassRowComesBeforeTheSellerRow() public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        _buyPass(alice, FOREVER, founderA);
        assertEq(_why(founderA, planA, 0), PASS, "the pass row comes before the seller row");
        assertEq(_why(founderB, planA, 0), 0, "the runner of another plan has nothing here");
    }

    // ================================================== the rows of the rule ===========================================

    function test_thePassRowComesAfterFreeAndBoughtAndBeforeBackingAndTheSeller() public {
        _rich(alice);
        _rich(founderA);
        _offerAll();
        uint32 free = _publish(0, FREE | BACKERS);
        uint32 bought = _publish(4 * uint64(DOLLAR), 0);
        uint32 backers = _publish(0, BACKERS);
        vm.prank(alice);
        sales.buyItem(planA, bought, alice, type(uint256).max, 10_000);
        _back(treasuryA, alice, 10e6);
        assertEq(sales.why(alice, sales.itemId(planA, backers)), 5, "a backer, no pass yet");
        _buyPass(alice, SO_FAR, alice);
        assertEq(sales.why(alice, sales.itemId(planA, free)), 1, "free first");
        assertEq(sales.why(alice, sales.itemId(planA, bought)), 2, "then bought");
        assertEq(sales.why(alice, sales.itemId(planA, backers)), 3, "the pass before backing");
        _buyPass(founderA, SO_FAR, founderA);
        assertEq(sales.why(founderA, sales.itemId(planA, backers)), 3, "and before the plan's own team");
        assertEq(sales.why(founderA, sales.itemId(planA, free)), 1);
    }

    function test_aPassOnOnePlanOpensNothingOnAnother() public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        _buyPass(alice, FOREVER, alice);
        vm.prank(founderB);
        sales.publishItem(planB, 0, 0, 0, _lock(planB, 0), _list(planB, 0));
        assertFalse(sales.hasAccess(alice, sales.itemId(planB, 0)));
        assertFalse(sales.hasAccess(alice, _id(planB, 0)));
    }

    function testFuzz_hasAccessNeverRevertsForAPassHolderOnAnyId(address who, bytes calldata junk, uint32 tail) public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        _rich(bob);
        _buyPass(alice, FOREVER, alice);
        _buyPass(bob, SO_FAR, bob);
        sales.hasAccess(who, junk);
        sales.hasAccess(alice, junk);
        sales.hasAccess(alice, _id(planA, tail));
        sales.why(alice, _id(planA, tail));
        sales.hasAccess(bob, _id(planA, tail));
        sales.hasAccess(alice, _id(bytes32(junk.length), tail));
    }

    // ================================================== buying a post a pass already covers ===========================

    function test_aPostAPassCoversCannotBeBoughtForThePassHolderAndNothingIsTaken() public {
        _rich(alice);
        _rich(bob);
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _offerAll();
        _buyPass(alice, SO_FAR, alice);
        uint256 before = usd.balanceOf(alice);
        vm.prank(alice);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        vm.prank(bob);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000); // a gift of a post the recipient's pass covers
        assertEq(usd.balanceOf(alice), before);
        assertEq(sales.owedOf(planA), 19e6, "only the pass was ever paid for");
    }

    function test_aPostPublishedAfterTheBuyIsNotCoveredAndCanBeBoughtThenTheBoughtRowAnswers() public {
        _rich(alice);
        _publish(0, 0);
        _offerAll();
        _buyPass(alice, SO_FAR, alice);
        uint32 later = _publishAt(T0 + 1, 4 * uint64(DOLLAR), 0);
        assertFalse(_open(alice, later));
        vm.prank(alice);
        sales.buyItem(planA, later, alice, type(uint256).max, 10_000);
        assertEq(sales.why(alice, sales.itemId(planA, later)), 2);
    }

    function test_aHolderOfForeverCannotBuyAnyPostOrAnyOtherScope() public {
        _rich(alice);
        uint32 n = _publish(4 * uint64(DOLLAR), 0);
        _offerAll();
        _buyPass(alice, FOREVER, alice);
        uint32 later = _publishAt(T0 + 10 * YEAR, 4 * uint64(DOLLAR), 0);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, n, alice, type(uint256).max, 10_000);
        vm.expectRevert(AccessSales.AlreadyOwned.selector);
        sales.buyItem(planA, later, alice, type(uint256).max, 10_000);
        vm.stopPrank();
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.AlreadyOwned.selector);
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.AlreadyOwned.selector);
        _tryBuyPass(alice, FOREVER, alice, AccessSales.AlreadyOwned.selector);
    }

    // ================================================== buying again: allowed after something new, refused before =====

    function test_soFarCanBeBoughtAgainAfterANewPostAndNotBefore() public {
        _rich(alice);
        _offerAll();
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.AlreadyOwned.selector); // no posts at all: it would reach nothing
        _publish(0, 0);
        _buyPass(alice, SO_FAR, alice);
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.AlreadyOwned.selector); // nothing new
        vm.warp(T0 + 1000);
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.AlreadyOwned.selector); // time passing alone adds nothing
        assertEq(_publish(0, 0), 1); // a post 1,000 seconds past the old buy
        _buyPass(alice, SO_FAR, alice); // the new post is past the old buy: allowed
        (uint64 got,,) = sales.passOf(planA, alice);
        assertEq(got, T0 + 1000, "the time moved forward");
        assertTrue(_open(alice, 1));
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.AlreadyOwned.selector);
    }

    /// @dev A post put up in the very second of the buy is already in the pass, so buying again adds nothing.
    function test_aPostFromTheBuysOwnSecondDoesNotMakeABuyAgainWorthIt() public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        _buyPass(alice, SO_FAR, alice);
        _publish(0, 0); // same second
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.AlreadyOwned.selector);
        _publishAt(T0 + 1, 0, 0);
        _buyPass(alice, SO_FAR, alice);
    }

    function test_theYearCanBeBoughtAgainOnlyOnceTheOldWindowHasEndedAndSomethingNewIsPastIt() public {
        _rich(alice);
        _offerAll();
        _buyPass(alice, PLUS_YEAR, alice); // first buy, even with no posts
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.AlreadyOwned.selector); // nothing published past the window
        _publishAt(T0 + 100, 0, 0);
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.AlreadyOwned.selector); // new post, but inside the window
        _publishAt(T0 + YEAR, 0, 0);
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.AlreadyOwned.selector); // the last second of the window
        vm.warp(T0 + YEAR + 5);
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.AlreadyOwned.selector); // the window ended, nothing new past it
        uint32 beyond = _publishAt(T0 + YEAR + 6, 0, 0);
        assertFalse(_open(alice, beyond), "this post is past the window");
        _buyPass(alice, PLUS_YEAR, alice); // one second past the window: allowed
        (, uint64 got,) = sales.passOf(planA, alice);
        assertEq(got, T0 + YEAR + 6);
        assertTrue(_open(alice, beyond));
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.AlreadyOwned.selector);
    }

    function test_theYearsBuyAgainEdgeIsExactlyOneSecondPastTheWindow() public {
        _rich(alice);
        _offerAll();
        _buyPass(alice, PLUS_YEAR, alice);
        _publishAt(T0 + YEAR, 0, 0); // the last second: inside
        _tryBuyPass(alice, PLUS_YEAR, alice, AccessSales.AlreadyOwned.selector);
        _publishAt(T0 + YEAR + 1, 0, 0); // the first second outside
        _buyPass(alice, PLUS_YEAR, alice);
    }

    function test_foreverCanBeBoughtOnlyOnceEvenAfterManyNewPosts() public {
        _rich(alice);
        _offerAll();
        _buyPass(alice, FOREVER, alice);
        _publishAt(T0 + 1, 0, 0);
        _publishAt(T0 + 10 * YEAR, 0, 0);
        _tryBuyPass(alice, FOREVER, alice, AccessSales.AlreadyOwned.selector);
    }

    function test_aFirstForeverIsAllowedWithNoPostsAndAfterOtherScopes() public {
        _rich(alice);
        _offerAll();
        _buyPass(alice, FOREVER, alice); // no posts at all
        _rich(bob);
        _publish(0, 0);
        _buyPass(bob, SO_FAR, bob);
        _buyPass(bob, PLUS_YEAR, bob);
        _buyPass(bob, FOREVER, bob);
        (uint64 a, uint64 b, uint64 c) = sales.passOf(planA, bob);
        assertTrue(a != 0 && b != 0 && c != 0);
    }

    /// @dev A "so far" on top of a pass that already reaches the newest post adds nothing, whichever scope reaches it.
    function test_soFarIsRefusedWhenAnotherPassOfTheSamePersonAlreadyReachesTheNewestPost() public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        _buyPass(alice, PLUS_YEAR, alice);
        _publishAt(T0 + 100, 0, 0);
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.AlreadyOwned.selector);
        // Past the year's window the newest post is not reached any more: now it does add something.
        _publishAt(T0 + YEAR + 1, 0, 0);
        _buyPass(alice, SO_FAR, alice);
    }

    function test_aRefusedBuyAgainLeavesTheOldPassTheSame() public {
        _rich(alice);
        _offerAll();
        _publish(0, 0);
        _buyPass(alice, SO_FAR, alice);
        vm.warp(T0 + 500);
        _tryBuyPass(alice, SO_FAR, alice, AccessSales.AlreadyOwned.selector);
        (uint64 got,,) = sales.passOf(planA, alice);
        assertEq(got, T0);
        assertEq(sales.owedOf(planA), 19e6);
    }

    // ================================================== nothing moves access, nothing gives money back =================

    /// @dev "The ABI has no refund or transfer function" (D2, D5). Two checks on the compiled ABI. First, no function is named
    /// for moving access or giving money back (the platform key's two-step hand-over, `transferOwner`, step 6, moves the
    /// platform's key and is the one exception). Second, and the one that cannot be dodged by a clever name: **every function
    /// that changes state is on a list**, so a new one fails here until a person has read it and added it. Step 6 adds its
    /// own functions to the list.
    function test_theAbiHasNoFunctionThatMovesAccessOrGivesMoneyBack() public view {
        (string[] memory names, string[] memory changes) =
            _functionNames(vm.readFile("out/AccessSales.sol/AccessSales.json"));
        assertGt(names.length, 30, "the whole interface was read");
        string[11] memory banned = [
            "refund",
            "transfer",
            "move",
            "assign",
            "revoke",
            "withdraw",
            "resell",
            "reclaim",
            "cancelpass",
            "returnpass",
            "sellpass"
        ];
        for (uint256 i; i < names.length; ++i) {
            string memory lower = _lower(names[i]);
            if (keccak256(bytes(lower)) == keccak256("transferowner")) continue;
            for (uint256 j; j < banned.length; ++j) {
                assertFalse(
                    _contains(lower, banned[j]), string.concat("a function that moves access or money: ", names[i])
                );
            }
        }
        string[11] memory allowed = [
            "publishItem",
            "publishItems",
            "setItem",
            "setPassPrices",
            "setPeriodBackersFree",
            "proposePayout",
            "applyPayout",
            "buyItem",
            "buyPass",
            "claim",
            "sweep"
        ];
        // Step 5: subscriptions. Each was read: all of them pull only from the caller, or (`renew`) from a subscriber who
        // agreed to it, and none moves access or gives a dollar back; `cancel` only switches renewal off. `pause` and
        // `unpause` came with it (the renewal window reads when the last unpause was).
        string[9] memory allowedStep5 = [
            "setSubscription", "subscribe", "giftMonths", "resume", "setMaxPrice", "cancel", "renew", "pause", "unpause"
        ];
        // Step 6: the owner's notices and two-step key (`transferOwner` hands over the platform's key, never anyone's
        // access or money), and the Pair signers' queue (`cancelPending`, `applyQueued`: they write only what a signer
        // queued, and a price or a flag, never an address's access or a dollar).
        string[8] memory allowedStep6 = [
            "proposeSplit",
            "applySplit",
            "proposeSink",
            "applySink",
            "transferOwner",
            "acceptOwner",
            "cancelPending",
            "applyQueued"
        ];
        // Step 8 of the operator renewals: a batch of renewals, the claim of what operators earned, and the owner's two
        // changes (the operators' slices and the list), each with its 14 days' notice. Each was read: renewMany pulls only
        // from subscribers who agreed, claimEarned pays only what a renewal accrued to the address it names, and the
        // proposals touch no access and no dollar.
        // Step 9, the signed buy: `buyFor` makes one of the four buys as the payer of an order the buyer signed. Read: only the
        // `AccessOrders` the contract made may call it (`NotOrders`), so nobody else can spend an allowance through it, and
        // it takes only from the payer and gives only what that buy gives.
        // The published lock (LOCK-AND-KEEPER.md A1): `queueLock`, `applyLock` and `cancelLock` change only which lock file an
        // item points to (never the list, never who owns what, never a dollar). Read: the runner alone queues, with 14 days'
        // notice in public, and either signer or the runner cancels.
        string[10] memory allowedOperators = [
            "renewMany",
            "claimEarned",
            "proposeCarve",
            "applyCarve",
            "proposeOperators",
            "applyOperators",
            "buyFor",
            "queueLock",
            "applyLock",
            "cancelLock"
        ];
        for (uint256 i; i < changes.length; ++i) {
            bool known;
            for (uint256 j; j < allowedOperators.length; ++j) {
                if (keccak256(bytes(changes[i])) == keccak256(bytes(allowedOperators[j]))) known = true;
            }
            for (uint256 j; j < allowed.length; ++j) {
                if (keccak256(bytes(changes[i])) == keccak256(bytes(allowed[j]))) known = true;
            }
            for (uint256 j; j < allowedStep5.length; ++j) {
                if (keccak256(bytes(changes[i])) == keccak256(bytes(allowedStep5[j]))) known = true;
            }
            for (uint256 j; j < allowedStep6.length; ++j) {
                if (keccak256(bytes(changes[i])) == keccak256(bytes(allowedStep6[j]))) known = true;
            }
            assertTrue(known, string.concat("a state-changing function nobody has read yet: ", changes[i]));
        }
        for (uint256 j; j < allowed.length; ++j) {
            assertTrue(_has(changes, allowed[j]), string.concat("listed but not in the ABI: ", allowed[j]));
        }
        for (uint256 j; j < allowedStep5.length; ++j) {
            assertTrue(_has(changes, allowedStep5[j]), string.concat("listed but not in the ABI: ", allowedStep5[j]));
        }
        for (uint256 j; j < allowedStep6.length; ++j) {
            assertTrue(_has(changes, allowedStep6[j]), string.concat("listed but not in the ABI: ", allowedStep6[j]));
        }
        for (uint256 j; j < allowedOperators.length; ++j) {
            assertTrue(
                _has(changes, allowedOperators[j]), string.concat("listed but not in the ABI: ", allowedOperators[j])
            );
        }
    }

    // ================================================== plumbing =======================================================

    /// @dev For step 7: the gas of a first pass buy and of a repeat one, and of the coverage read.
    function test_logTheGasOfAPassBuyAndOfTheAccessReadForTheStepSevenPins() public {
        _rich(alice);
        _rich(bob);
        uint32 n = _publish(0, 0);
        _offerAll();
        uint256 g = gasleft();
        _buyPass(alice, SO_FAR, alice);
        emit log_named_uint("buyPass, first pass of a plan (warm)", g - gasleft());
        g = gasleft();
        _buyPass(bob, SO_FAR, bob);
        emit log_named_uint("buyPass, next one (warm)", g - gasleft());
        bytes memory id = sales.itemId(planA, n);
        g = gasleft();
        assertTrue(sales.hasAccess(alice, id));
        emit log_named_uint("hasAccess via a pass (warm)", g - gasleft());
    }
}
