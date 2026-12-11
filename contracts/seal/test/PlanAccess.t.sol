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

    function _people(address a) internal pure returns (address[] memory u) {
        u = new address[](1);
        u[0] = a;
    }

    function _checkIn(address who) internal returns (uint256) {
        return access.checkIn(planA, _people(who));
    }

    /// @dev Move to second `target` the way a live plan does: its runner checks in every time unit on the way.
    function _advanceTo(uint256 target) internal {
        uint256 now_ = block.timestamp;
        while (now_ < target) {
            now_ = now_ + UNIT > target ? target : now_ + UNIT;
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
        assertFalse(
            access.hasAccess(alice, _id(planA, 0)), "and the old period too: nobody wrote it down while they held"
        );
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

    // ---- keeping the periods a backer was seen in (docs/next-version/BACKING-HISTORY.md)

    function test_aBackerKeepsThePeriodTheyWereSeenInAndNotTheNext() public {
        _back(treasuryA, alice, 10e6);
        assertEq(_checkIn(alice), 1);
        assertTrue(access.checkedIn(planA, alice, 0));
        _takeOut(treasuryA, sharesA, alice);
        assertTrue(access.hasAccess(alice, _id(planA, 0)), "they were seen in period 0");
        _wait(1);
        assertFalse(access.hasAccess(alice, _id(planA, 1)), "they stopped: the future is closed");
        _wait(2);
        assertTrue(access.hasAccess(alice, _id(planA, 0)), "and the kept period stays open");
        assertFalse(access.hasAccess(alice, _id(planA, 3)));
    }

    function test_aBackerNobodyCheckedInLosesThePeriodOnLeaving() public {
        _back(treasuryA, alice, 10e6);
        _takeOut(treasuryA, sharesA, alice);
        assertFalse(access.checkedIn(planA, alice, 0));
        assertFalse(access.hasAccess(alice, _id(planA, 0)));
    }

    function test_aBackerWhoComesBackKeepsEachSeenPeriodAndNotTheGap() public {
        _back(treasuryA, alice, 10e6);
        _checkIn(alice); // period 0
        _takeOut(treasuryA, sharesA, alice);
        _wait(2); // period 2
        _back(treasuryA, alice, 10e6);
        _checkIn(alice); // period 2
        _wait(1); // period 3, still holding
        assertTrue(access.hasAccess(alice, _id(planA, 0)));
        assertFalse(access.hasAccess(alice, _id(planA, 1)), "not backing in period 1");
        assertTrue(access.hasAccess(alice, _id(planA, 2)));
        assertTrue(access.hasAccess(alice, _id(planA, 3)), "holding now");
        _takeOut(treasuryA, sharesA, alice);
        assertFalse(access.hasAccess(alice, _id(planA, 3)), "period 3 was never written down");
        assertTrue(access.hasAccess(alice, _id(planA, 2)));
    }

    function test_aCheckInWritesOnlyTheCurrentPeriod() public {
        _back(treasuryA, alice, 10e6);
        _wait(1);
        assertEq(_checkIn(alice), 1);
        assertTrue(access.checkedIn(planA, alice, 1));
        assertFalse(access.checkedIn(planA, alice, 0), "no writing into the past");
        assertFalse(access.checkedIn(planA, alice, 2), "and none into the future");
        _takeOut(treasuryA, sharesA, alice);
        assertFalse(access.hasAccess(alice, _id(planA, 0)));
        assertTrue(access.hasAccess(alice, _id(planA, 1)));
    }

    function test_aCheckInForSomeoneWhoHoldsNothingWritesNothing() public {
        assertEq(_checkIn(carol), 0);
        assertFalse(access.checkedIn(planA, carol, 0));
        _back(treasuryA, alice, 10e6);
        _takeOut(treasuryA, sharesA, alice);
        assertEq(_checkIn(alice), 0, "they hold nothing at this moment");
        assertFalse(access.hasAccess(alice, _id(planA, 0)));
    }

    function test_aThirdPartyCanCheckInAndTheRecordIsTheBackers() public {
        _back(treasuryA, alice, 10e6);
        vm.prank(bob);
        assertEq(access.checkIn(planA, _people(alice)), 1);
        assertTrue(access.checkedIn(planA, alice, 0));
        assertFalse(access.checkedIn(planA, bob, 0), "the record is for the person named, not the caller");
        _takeOut(treasuryA, sharesA, alice);
        assertTrue(access.hasAccess(alice, _id(planA, 0)));
        assertFalse(access.hasAccess(bob, _id(planA, 0)));
    }

    function test_theSecondBeforeAPeriodBeginsStillWritesTheOldPeriod() public {
        _back(treasuryA, alice, 10e6);
        _advanceTo(T0 + MONTH - 1);
        assertEq(access.currentPeriod(planA), 0);
        _checkIn(alice);
        _takeOut(treasuryA, sharesA, alice);
        assertTrue(access.checkedIn(planA, alice, 0));
        assertFalse(access.checkedIn(planA, alice, 1));
        _advanceTo(T0 + MONTH);
        assertTrue(access.hasAccess(alice, _id(planA, 0)));
        assertFalse(access.hasAccess(alice, _id(planA, 1)), "backing at the end of period 0 is not backing in period 1");
    }

    function test_theFirstSecondOfAPeriodWritesThatPeriodOnly() public {
        _back(treasuryA, alice, 10e6);
        _advanceTo(T0 + MONTH);
        assertEq(access.currentPeriod(planA), 1);
        _checkIn(alice);
        _takeOut(treasuryA, sharesA, alice);
        assertTrue(access.checkedIn(planA, alice, 1));
        assertFalse(access.checkedIn(planA, alice, 0));
        assertTrue(access.hasAccess(alice, _id(planA, 1)));
        assertFalse(access.hasAccess(alice, _id(planA, 0)), "joined and seen in period 1 only");
    }

    function test_theLastSecondOfAPeriodWritesThatPeriodAndTheNextSecondTheNextOne() public {
        _back(treasuryA, alice, 10e6);
        _advanceTo(T0 + 2 * MONTH - 1);
        assertEq(access.currentPeriod(planA), 1);
        _checkIn(alice);
        assertTrue(access.checkedIn(planA, alice, 1));
        _advanceTo(T0 + 2 * MONTH);
        assertEq(access.currentPeriod(planA), 2);
        assertFalse(access.checkedIn(planA, alice, 2), "the next period's first second has not been written");
        assertEq(_checkIn(alice), 1);
        assertTrue(access.checkedIn(planA, alice, 2));
    }

    function test_buyingInTheLastSecondOfAPeriodGivesThatPeriodNotTwo() public {
        _advanceTo(T0 + MONTH - 1);
        _back(treasuryA, bob, 10e6);
        _checkIn(bob);
        _advanceTo(T0 + MONTH);
        _takeOut(treasuryA, sharesA, bob);
        assertTrue(access.hasAccess(bob, _id(planA, 0)));
        assertFalse(access.hasAccess(bob, _id(planA, 1)), "one second of backing is one period, not two");
    }

    function test_aRecordFromBeforeIsNotUndoneByNewTerms() public {
        _back(treasuryA, alice, 10e6);
        _checkIn(alice);
        uint128 above = uint128(sharesA.balanceOf(alice) + 1);
        vm.prank(founderA);
        access.setTerms(planA, above, 0);
        _takeOut(treasuryA, sharesA, alice);
        assertTrue(access.hasAccess(alice, _id(planA, 0)), "a stricter minimum later does not reach back");
    }

    function test_theMinimumIsReadWhenCheckingIn() public {
        _back(treasuryA, alice, 1e6);
        _back(treasuryA, bob, 50e6);
        uint128 above = uint128(sharesA.balanceOf(alice) + 1);
        vm.prank(founderA);
        access.setTerms(planA, above, 0);
        address[] memory both = new address[](2);
        (both[0], both[1]) = (alice, bob);
        assertEq(access.checkIn(planA, both), 1, "dust is skipped, the real backer is written");
        assertFalse(access.checkedIn(planA, alice, 0));
        assertTrue(access.checkedIn(planA, bob, 0));
    }

    function test_aNameListedTwiceIsWrittenOnceAndOtherNamesAreNotBlocked() public {
        _back(treasuryA, alice, 10e6);
        address[] memory list = new address[](3);
        (list[0], list[1], list[2]) = (carol, alice, alice);
        assertEq(access.checkIn(planA, list), 1);
        assertEq(access.checkIn(planA, list), 0, "nothing new the second time");
    }

    function test_checkInLogsOnlyNewRecords() public {
        _back(treasuryA, alice, 10e6);
        vm.expectEmit(true, true, false, true);
        emit PlanAccess.CheckedIn(planA, alice, 0);
        _checkIn(alice);
        vm.recordLogs();
        _checkIn(alice);
        assertEq(vm.getRecordedLogs().length, 0);
    }

    function test_aRecordOfOnePlanDoesNotOpenAnother() public {
        _back(treasuryA, alice, 10e6);
        _checkIn(alice);
        _takeOut(treasuryA, sharesA, alice);
        assertTrue(access.hasAccess(alice, _id(planA, 0)));
        assertFalse(access.hasAccess(alice, _id(planB, 0)));
        assertEq(access.checkIn(planB, _people(alice)), 0, "alice holds no plan B Shares");
    }

    function test_checkInRefusesAnUnknownPlanAndTooLongAList() public {
        vm.expectRevert(PlanAccess.UnknownPlan.selector);
        access.checkIn(bytes32(uint256(1)), _people(alice));
        address[] memory many = new address[](access.MAX_CHECK_INS() + 1);
        vm.expectRevert(PlanAccess.TooManyPeople.selector);
        access.checkIn(planA, many);
        assertEq(access.checkIn(planA, new address[](access.MAX_CHECK_INS())), 0, "the limit itself is allowed");
    }

    function test_theRecordHoldsAcrossTheEdgeOfAStorageWord() public {
        _back(treasuryA, alice, 10e6);
        vm.warp(T0 + 255 * MONTH);
        assertEq(access.currentPeriod(planA), 255);
        _checkIn(alice);
        vm.warp(T0 + 256 * MONTH);
        assertEq(access.currentPeriod(planA), 256);
        _checkIn(alice);
        assertTrue(access.checkedIn(planA, alice, 255));
        assertTrue(access.checkedIn(planA, alice, 256));
        assertFalse(access.checkedIn(planA, alice, 0), "bit 0 of word 1 is not bit 0 of word 0");
        assertFalse(access.checkedIn(planA, alice, 254));
        assertFalse(access.checkedIn(planA, alice, 257));
    }

    /// @dev What a record is not: one balance can be written down under several addresses, one transfer and one check-in
    /// each. Documented in BACKING-HISTORY.md; nothing may use the answer as a count of backers or seats.
    function test_oneBalanceCanBeWrittenDownUnderManyAddresses() public {
        _back(treasuryA, alice, 10e6);
        _checkIn(alice);
        address[3] memory others = [carol, bob, founderB];
        address holder = alice;
        for (uint256 i; i < others.length; ++i) {
            uint256 all = sharesA.balanceOf(holder);
            uint256 g = gasleft();
            vm.prank(holder);
            sharesA.transfer(others[i], all);
            assertEq(_checkIn(others[i]), 1);
            emit log_named_uint("one more address: a transfer and a check-in (gas)", g - gasleft());
            holder = others[i];
        }
        assertTrue(access.hasAccess(alice, _id(planA, 0)));
        for (uint256 i; i < others.length; ++i) {
            assertTrue(access.hasAccess(others[i], _id(planA, 0)));
        }
    }

    function testFuzz_aRecordOpensOnlyItsOwnPeriod(uint8 waited, uint32 asked) public {
        waited = uint8(bound(waited, 0, 6));
        _back(treasuryA, alice, 10e6);
        _wait(waited);
        _checkIn(alice);
        _takeOut(treasuryA, sharesA, alice);
        assertEq(access.hasAccess(alice, _id(planA, asked)), asked == waited);
    }

    // ---- what a key server pays to ask (a read-only call, so no gas for the operator; storage is warm here, so a cold read adds about 2,100 per slot)

    function test_gas_hasAccessIsTwoOrThreeStorageReadsBeyondTheLauncherLookup() public {
        _back(treasuryA, alice, 10e6);
        _checkIn(alice);
        bytes memory id = _id(planA, 0);
        uint256 g = gasleft();
        access.hasAccess(alice, id);
        uint256 seen = g - gasleft();
        _takeOut(treasuryA, sharesA, alice);
        g = gasleft();
        access.hasAccess(bob, id);
        uint256 refused = g - gasleft();
        emit log_named_uint("hasAccess, person with a record (gas)", seen);
        emit log_named_uint("hasAccess, person with nothing (gas)", refused);
        assertLt(seen, refused, "a record answers before the Shares are read");
        assertLt(seen, 8000);
        assertLt(refused, 16_000);
    }

    // ---- the period arithmetic the JavaScript planner shares

    /// @dev `packages/creaton-core/src/storage/seal-checkin.ts` works out the current period from a plan's launch time, the
    /// period length and a clock. Both sides are held to one list (numbers are decimal strings: they pass 2^53), so the
    /// planner cannot drift from the contract: the edges of a period, of a storage word, and the saturation at 2^32 - 1.
    function test_periodsMatchTheSharedVectors() public {
        string memory json = vm.readFile("../../packages/creaton-core/test-fixtures/plan-access-periods.json");
        uint256 launchedAt = launcher.projectByKey(planA).launchedAt;
        uint256 i;
        for (;; ++i) {
            string memory at = string.concat(".cases[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, at)) break;
            // forge-lint: disable-next-line(unsafe-typecast)
            uint64 length = uint64(vm.parseUint(vm.parseJsonString(json, string.concat(at, ".periodSeconds"))));
            uint256 offset = vm.parseUint(vm.parseJsonString(json, string.concat(at, ".offset")));
            uint256 want = vm.parseUint(vm.parseJsonString(json, string.concat(at, ".period")));
            PlanAccess withLength = new PlanAccess(ILauncherPlans(address(launcher)), length);
            vm.warp(launchedAt + offset);
            assertEq(withLength.currentPeriod(planA), want, string.concat("case ", vm.toString(i)));
        }
        assertGt(i, 20, "the fixture should hold its cases");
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
