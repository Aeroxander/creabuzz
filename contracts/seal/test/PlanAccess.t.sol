// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {Launcher} from "pot/Launcher.sol";
import {Parts} from "pot/Parts.sol";
import {Treasury} from "pot/Treasury.sol";
import {ShareToken} from "pot/ShareToken.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {PlanAccess, ILauncherPlans} from "../src/PlanAccess.sol";

/// @notice PlanAccess against the real pot: two plans launched through the real Launcher, backers who join and take
/// their money out through the real Treasury. Nothing about the pot is faked except the dollar token.
contract PlanAccessTest is Test {
    uint32 internal constant UNIT = 7 days;
    uint64 internal constant MONTH = 30 days;
    uint256 internal constant T0 = 1_700_000_000;

    QuoteToken internal usd;
    Launcher internal launcher;
    PlanAccess internal access;

    address internal founderA = makeAddr("founderA");
    address internal founderB = makeAddr("founderB");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    bytes32 internal planA;
    bytes32 internal planB;
    Treasury internal treasuryA;
    Treasury internal treasuryB;
    ShareToken internal sharesA;

    function setUp() public {
        vm.warp(T0);
        usd = new QuoteToken();
        launcher = new Launcher(
            makeAddr("admin"),
            Launcher.Platform({
                quote: IERC20(address(usd)), platform: makeAddr("platform"), feeBps: 200, unit: UNIT, agentUsd: 25e6
            }),
            new Parts()
        );
        access = new PlanAccess(ILauncherPlans(address(launcher)), MONTH);
        (planA, treasuryA, sharesA) = _launch(founderA, "plan-a");
        (planB, treasuryB,) = _launch(founderB, "plan-b");
    }

    function _launch(address who, bytes32 id) internal returns (bytes32 key, Treasury t, ShareToken shares) {
        bytes32 h = launcher.settingsHash();
        vm.prank(who);
        (address sh,, address tr,) =
            launcher.launch(id, "Plan", "PLN", Launcher.Terms({ratePpm: 1000, teamPool: 10_000_000e18}), h);
        return (launcher.keyOf(who, id), Treasury(tr), ShareToken(sh));
    }

    function _back(Treasury t, address who, uint256 dollars) internal {
        usd.mint(who, dollars);
        vm.startPrank(who);
        usd.approve(address(t), dollars);
        t.join(dollars, 0, who);
        vm.stopPrank();
    }

    function _takeOut(Treasury t, ShareToken shares, address who) internal {
        uint256 n = shares.balanceOf(who);
        vm.prank(who);
        t.leave(n, 0, who);
    }

    function _id(bytes32 plan, uint32 period) internal pure returns (bytes memory) {
        return abi.encodePacked(plan, period);
    }

    /// @dev Let `periods` periods pass. A pot closes its door to new backers when its runner stops checking in, so both
    /// runners check in every time unit, as a live plan's would.
    function _wait(uint256 periods) internal {
        uint256 now_ = block.timestamp; // kept in a variable: the compiler may reuse `block.timestamp` across `vm.warp`
        uint256 end = now_ + periods * MONTH;
        while (now_ < end) {
            now_ = now_ + UNIT > end ? end : now_ + UNIT;
            vm.warp(now_);
            vm.prank(founderA);
            treasuryA.checkIn(bytes32(0));
            vm.prank(founderB);
            treasuryB.checkIn(bytes32(0));
        }
    }

    // ---- the four cases the key servers need

    function test_memberInThePeriodHasAccess() public {
        _back(treasuryA, alice, 10e6);
        assertTrue(access.hasAccess(alice, _id(planA, 0)));
        _wait(1);
        assertEq(access.currentPeriod(planA), 1);
        assertTrue(access.hasAccess(alice, _id(planA, 1)));
    }

    function test_notAMemberHasNoAccess() public {
        _back(treasuryA, alice, 10e6);
        assertFalse(access.hasAccess(bob, _id(planA, 0)));
    }

    function test_aMemberWhoLeftBeforeThePeriodHasNoAccess() public {
        _back(treasuryA, alice, 10e6);
        assertTrue(access.hasAccess(alice, _id(planA, 0)));
        _takeOut(treasuryA, sharesA, alice);
        _wait(1);
        assertFalse(access.hasAccess(alice, _id(planA, 1)), "left in period 0, period 1 is closed to them");
        assertFalse(access.hasAccess(alice, _id(planA, 0)), "and the old period too: they hold nothing now");
    }

    function test_aMemberOfAnotherPlanHasNoAccess() public {
        _back(treasuryA, alice, 10e6);
        assertTrue(access.hasAccess(alice, _id(planA, 0)));
        assertFalse(access.hasAccess(alice, _id(planB, 0)));
        _back(treasuryB, bob, 10e6);
        assertTrue(access.hasAccess(bob, _id(planB, 0)));
        assertFalse(access.hasAccess(bob, _id(planA, 0)));
    }

    // ---- periods

    function test_aPeriodThatHasNotStartedIsClosedToEveryone() public {
        _back(treasuryA, alice, 10e6);
        assertFalse(access.hasAccess(alice, _id(planA, 1)));
        assertFalse(access.hasAccess(alice, _id(planA, type(uint32).max)));
        vm.warp(block.timestamp + MONTH - (block.timestamp - T0) - 1); // one second before period 1
        assertFalse(access.hasAccess(alice, _id(planA, 1)));
        vm.warp(block.timestamp + 1); // the second period 1 begins
        assertTrue(access.hasAccess(alice, _id(planA, 1)));
    }

    function test_anEarlierPeriodIsClosedByDefault() public {
        _wait(2);
        _back(treasuryA, bob, 10e6); // joins in period 2
        assertTrue(access.hasAccess(bob, _id(planA, 2)));
        assertFalse(access.hasAccess(bob, _id(planA, 1)));
        assertFalse(access.hasAccess(bob, _id(planA, 0)));
    }

    function test_lookbackOpensEarlierPeriodsForNewBackers() public {
        vm.prank(founderA);
        access.setTerms(planA, 0, 2);
        _wait(3);
        _back(treasuryA, bob, 10e6); // joins in period 3
        assertTrue(access.hasAccess(bob, _id(planA, 3)));
        assertTrue(access.hasAccess(bob, _id(planA, 2)));
        assertTrue(access.hasAccess(bob, _id(planA, 1)));
        assertFalse(access.hasAccess(bob, _id(planA, 0)), "three periods back is past a lookback of two");
        assertFalse(access.hasAccess(bob, _id(planB, 1)), "the setting is the plan's own");
    }

    function test_theTwoPeriodsAreIndependent() public {
        _back(treasuryA, alice, 10e6); // period 0
        _wait(1);
        _takeOut(treasuryA, sharesA, alice); // leaves in period 1
        _back(treasuryA, bob, 10e6); // joins in period 1
        assertFalse(access.hasAccess(alice, _id(planA, 1)));
        assertTrue(access.hasAccess(bob, _id(planA, 1)));
        assertFalse(access.hasAccess(bob, _id(planA, 0)), "bob never paid for period 0");
    }

    // ---- who counts

    function test_dustDoesNotCountWhenTheRunnerSetsAMinimum() public {
        _back(treasuryA, alice, 1e6); // the smallest join, one dollar
        _back(treasuryA, bob, 50e6);
        uint256 aliceShares = sharesA.balanceOf(alice);
        uint256 bobShares = sharesA.balanceOf(bob);
        assertTrue(access.hasAccess(alice, _id(planA, 0)), "no minimum: any backer");
        vm.prank(founderA);
        access.setTerms(planA, uint128(aliceShares + 1), 0);
        assertFalse(access.hasAccess(alice, _id(planA, 0)));
        assertTrue(access.hasAccess(bob, _id(planA, 0)));
        assertGt(bobShares, aliceShares);
    }

    function test_sharesMovedToAnotherAddressMoveTheAccess() public {
        _back(treasuryA, alice, 10e6);
        uint256 n = sharesA.balanceOf(alice);
        vm.prank(alice);
        sharesA.transfer(carol, n);
        assertFalse(access.hasAccess(alice, _id(planA, 0)));
        assertTrue(access.hasAccess(carol, _id(planA, 0)));
    }

    // ---- bad input never reverts

    function test_malformedAndUnknownIdsAreAnswerNo() public {
        _back(treasuryA, alice, 10e6);
        assertFalse(access.hasAccess(alice, ""));
        assertFalse(access.hasAccess(alice, abi.encodePacked(planA)));
        assertFalse(access.hasAccess(alice, abi.encodePacked(planA, uint32(0), uint8(0))));
        assertFalse(access.hasAccess(alice, _id(bytes32(uint256(1)), 0)), "a plan the Launcher does not know");
        assertFalse(access.hasAccess(address(0), _id(planA, 0)));
    }

    function testFuzz_hasAccessNeverReverts(address who, bytes calldata junk) public view {
        access.hasAccess(who, junk);
    }

    function testFuzz_onlyTheRightPlanAndPeriodOpen(uint32 period, uint8 waited) public {
        _back(treasuryA, alice, 10e6);
        _wait(waited);
        bool open = access.hasAccess(alice, _id(planA, period));
        assertEq(open, period == waited, "default terms open exactly the current period");
        assertFalse(access.hasAccess(alice, _id(planB, period)));
    }

    // ---- settings

    function test_onlyTheRunnerSetsTerms() public {
        vm.prank(alice);
        vm.expectRevert(PlanAccess.NotRunner.selector);
        access.setTerms(planA, 1, 1);
        vm.prank(founderB);
        vm.expectRevert(PlanAccess.NotRunner.selector);
        access.setTerms(planA, 1, 1);
        vm.prank(founderA);
        vm.expectEmit(true, false, false, true);
        emit PlanAccess.TermsSet(planA, 5, 3);
        access.setTerms(planA, 5, 3);
        (uint128 minShares, uint32 lookback) = access.termsOf(planA);
        assertEq(minShares, 5);
        assertEq(lookback, 3);
    }

    function test_termsOfAnUnknownPlanAndTooLongALookbackAreRefused() public {
        vm.prank(founderA);
        vm.expectRevert(PlanAccess.UnknownPlan.selector);
        access.setTerms(bytes32(uint256(1)), 0, 0);
        uint32 tooLong = access.MAX_LOOKBACK() + 1;
        vm.prank(founderA);
        vm.expectRevert(PlanAccess.LookbackTooLong.selector);
        access.setTerms(planA, 0, tooLong);
        vm.expectRevert(PlanAccess.UnknownPlan.selector);
        access.currentPeriod(bytes32(uint256(1)));
    }

    function test_aZeroPeriodLengthIsRefused() public {
        vm.expectRevert(PlanAccess.BadPeriodLength.selector);
        new PlanAccess(ILauncherPlans(address(launcher)), 0);
    }

    // ---- the id layout the Rust side builds

    function test_contentIdIsPlanThenBigEndianPeriod() public view {
        bytes memory id = access.contentId(planA, 0x01020304);
        assertEq(id.length, 36);
        assertEq(id, abi.encodePacked(planA, bytes4(0x01020304)));
        assertEq(
            access.contentId(bytes32(uint256(0xab)), 7),
            hex"00000000000000000000000000000000000000000000000000000000000000ab00000007"
        );
    }
}
