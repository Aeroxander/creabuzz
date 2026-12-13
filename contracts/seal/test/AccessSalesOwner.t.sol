// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Pair} from "pot/Pair.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {PlanAccess, ILauncherPlans} from "../src/PlanAccess.sol";
import {AccessSalesFixture, _lock, _list, _itemIn} from "./AccessSalesFixture.sol";
import {EmptySink} from "./AccessSalesMoney.t.sol";
import {HostilePlan} from "./AccessSales.t.sol";

/// @notice Step 6 of docs/next-version/ACCESS-AND-PAYMENTS.md, against the real pot and a real Pair: the owner (a split
/// change and a new sink with 14 days' notice and hard caps, the two-step key, the pause with everything it must leave
/// alone) and the one-signer rules of a Pair-run plan (the safe direction at once, the rest queued 14 days, either signer
/// cancels).
contract AccessSalesOwnerTest is AccessSalesFixture {
    uint256 internal constant D = 1e6;
    uint64 internal constant NOTICE = 14 days;
    AccessSales.Bucket internal constant PLATFORM = AccessSales.Bucket.Platform;
    AccessSales.Bucket internal constant KEYS = AccessSales.Bucket.Key;
    AccessSales.Bucket internal constant STORAGE = AccessSales.Bucket.Storage;
    AccessSales.Scope internal constant SO_FAR = AccessSales.Scope.SoFar;
    AccessSales.Scope internal constant YEAR = AccessSales.Scope.SoFarPlusYear;
    AccessSales.Scope internal constant FOREVER = AccessSales.Scope.Forever;
    uint64 internal constant KEEP = type(uint64).max;
    uint8 internal constant Q_ITEM = 1;
    uint8 internal constant Q_PASSES = 2;
    uint8 internal constant Q_SUB = 3;
    uint64 internal constant MIN = 100_000;

    // ================================================== helpers ========================================================

    function _fund(address who, uint256 amount) internal {
        usd.mint(who, amount);
        vm.prank(who);
        usd.approve(address(sales), type(uint256).max);
    }

    function _buy(address who, uint32 n) internal {
        _fund(who, 4 * D);
        vm.prank(who);
        sales.buyItem(planA, n, who, type(uint256).max, 10_000);
    }

    function _split(uint16 p, uint16 k, uint16 s) internal pure returns (AccessSales.Split memory) {
        return AccessSales.Split(p, k, s);
    }

    function _proposeSplit(uint16 p, uint16 k, uint16 s) internal {
        vm.prank(salesOwner);
        sales.proposeSplit(_split(p, k, s));
    }

    function _applySplitAfterNotice() internal {
        vm.warp(vm.getBlockTimestamp() + NOTICE);
        vm.prank(salesOwner);
        sales.applySplit();
    }

    function _setSinkNow(AccessSales.Bucket b, address sink) internal {
        vm.prank(salesOwner);
        sales.proposeSink(b, sink);
        vm.warp(vm.getBlockTimestamp() + NOTICE);
        vm.prank(salesOwner);
        sales.applySink(b);
    }

    function _currentSplit() internal view returns (uint16 p, uint16 k, uint16 s) {
        (AccessSales.Split memory cur,,) = sales.currentSplit();
        return (cur.platformBps, cur.keyBps, cur.storageBps);
    }

    function _sinkDue(AccessSales.Bucket b) internal view returns (address sink, uint64 due) {
        return sales.pendingSinks(uint8(b));
    }

    /// @dev What a person with no backing, pass or subscription pays for an item: zero for free, the price, or "never" (not
    /// for sale). Written here from the rules, not from the contract.
    function _cost(uint64 price, uint8 flags) internal pure returns (uint256) {
        if (flags & FREE != 0) return 0;
        if (flags & NOT_FOR_SALE != 0 || price == 0) return type(uint256).max;
        return price;
    }

    function _costOfPrice(uint64 price) internal pure returns (uint256) {
        return price == 0 ? type(uint256).max : price;
    }

    // ================================================== who may call the owner's functions =============================

    function test_everyOwnerFunctionRefusesAnyoneElse() public {
        address[4] memory strangers = [alice, founderA, address(sales), address(this)];
        for (uint256 i; i < strangers.length; ++i) {
            vm.startPrank(strangers[i]);
            vm.expectRevert(AccessSales.NotOwner.selector);
            sales.proposeSplit(_split(100, 0, 0));
            vm.expectRevert(AccessSales.NotOwner.selector);
            sales.applySplit();
            vm.expectRevert(AccessSales.NotOwner.selector);
            sales.proposeSink(PLATFORM, alice);
            vm.expectRevert(AccessSales.NotOwner.selector);
            sales.applySink(PLATFORM);
            vm.expectRevert(AccessSales.NotOwner.selector);
            sales.transferOwner(strangers[i]);
            vm.expectRevert(AccessSales.NotOwner.selector);
            sales.pause();
            vm.expectRevert(AccessSales.NotOwner.selector);
            sales.unpause();
            vm.stopPrank();
        }
        assertEq(sales.owner(), salesOwner);
        assertEq(sales.pendingOwner(), address(0));
    }

    // ================================================== the split ======================================================

    function test_aSplitChangeWaitsExactlyFourteenDaysAndShowsItselfUntilThen() public {
        vm.expectEmit(address(sales));
        emit AccessSales.SplitProposed(700, 0, 0, uint64(T0 + NOTICE));
        _proposeSplit(700, 0, 0);
        (AccessSales.Split memory cur, AccessSales.Split memory pending, uint64 at) = sales.currentSplit();
        assertEq(cur.platformBps, 500);
        assertEq(pending.platformBps, 700);
        assertEq(at, T0 + NOTICE);
        vm.warp(T0 + NOTICE - 1);
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applySplit();
        (uint256 creator, uint256 platform,,) = sales.splitOf(1_000_000);
        assertEq(platform, 50_000, "the old split until it is applied");
        assertEq(creator, 950_000);
        vm.warp(T0 + NOTICE);
        vm.expectEmit(address(sales));
        emit AccessSales.SplitApplied(700, 0, 0);
        vm.prank(salesOwner);
        sales.applySplit();
        (creator, platform,,) = sales.splitOf(1_000_000);
        assertEq(platform, 70_000);
        assertEq(creator, 930_000);
        (cur, pending, at) = sales.currentSplit();
        assertEq(cur.platformBps, 700);
        assertEq(pending.platformBps, 0, "nothing waits any more");
        assertEq(at, 0);
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applySplit();
    }

    function test_theNoticeRunningOutChangesNothingUntilTheOwnerApplies() public {
        uint32 n = _publish(4 * uint64(D), 0);
        _proposeSplit(1000, 0, 0);
        vm.warp(T0 + 40 days);
        (, uint256 platform,,) = sales.splitOf(4 * D);
        assertEq(platform, 200_000, "still the old split");
        _buy(alice, n);
        assertEq(sales.poolOf(PLATFORM), 200_000, "a sale after the notice but before the apply keeps the old split");
        vm.prank(salesOwner);
        sales.applySplit();
        _buy(bob, n);
        assertEq(sales.poolOf(PLATFORM), 200_000 + 400_000, "and the next one the new");
    }

    function test_aNewerProposalReplacesTheOlderOneAndRestartsTheNotice() public {
        _proposeSplit(700, 0, 0);
        vm.warp(T0 + 10 days);
        _proposeSplit(900, 0, 0);
        (, AccessSales.Split memory pending, uint64 at) = sales.currentSplit();
        assertEq(pending.platformBps, 900);
        assertEq(at, T0 + 10 days + NOTICE);
        vm.warp(T0 + NOTICE); // the first proposal's day
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applySplit();
        vm.warp(T0 + 10 days + NOTICE - 1);
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applySplit();
        vm.warp(T0 + 10 days + NOTICE);
        vm.prank(salesOwner);
        sales.applySplit();
        (uint16 p,,) = _currentSplit();
        assertEq(p, 900, "the older 700 never applied");
    }

    /// @dev "Never for a sale already made": the parts are written at the sale, so a split applied later changes none of them.
    function test_aSplitChangeNeverTouchesASaleAlreadyMade() public {
        uint32 n = _publish(4 * uint64(D), 0);
        _buy(alice, n);
        assertEq(sales.owedOf(planA), 3_800_000);
        assertEq(sales.poolOf(PLATFORM), 200_000);
        _proposeSplit(1000, 0, 0);
        _applySplitAfterNotice();
        assertEq(sales.owedOf(planA), 3_800_000, "what the creator earned is what it was");
        assertEq(sales.poolOf(PLATFORM), 200_000, "and so is what Creaton's bucket holds");
        _buy(bob, n);
        assertEq(sales.owedOf(planA), 3_800_000 + 3_600_000, "the next sale pays the new split");
        assertEq(sales.poolOf(PLATFORM), 200_000 + 400_000);
        assertEq(usd.balanceOf(address(sales)), 8 * D, "and every dollar is still held");
    }

    function test_aBuyerWhoSignedTheOldCutIsRefusedAtTheNewOneAndNothingIsTaken() public {
        uint32 n = _publish(4 * uint64(D), 0);
        _proposeSplit(700, 0, 0);
        _applySplitAfterNotice();
        _fund(alice, 4 * D);
        vm.startPrank(alice);
        vm.expectRevert(AccessSales.CutAboveMax.selector);
        sales.buyItem(planA, n, alice, 4 * D, 500);
        assertEq(usd.balanceOf(alice), 4 * D);
        sales.buyItem(planA, n, alice, 4 * D, 700);
        vm.stopPrank();
        assertEq(usd.balanceOf(alice), 0);
    }

    function test_theCapsHoldAtTheEdgeAndOneOverIsRefused() public {
        _setSinkNow(KEYS, address(new EmptySink()));
        _setSinkNow(STORAGE, address(new EmptySink()));
        vm.startPrank(salesOwner);
        sales.proposeSplit(_split(1000, 1000, 0)); // all three together: exactly 20%
        sales.proposeSplit(_split(1000, 0, 1000));
        sales.proposeSplit(_split(0, 0, 0)); // no cut at all is allowed
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(_split(1000, 1000, 1)); // 2001 together
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(_split(1001, 0, 0));
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(_split(0, 1001, 0));
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(_split(0, 0, 1001));
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(_split(type(uint16).max, type(uint16).max, type(uint16).max));
        vm.stopPrank();
        (, AccessSales.Split memory pending,) = sales.currentSplit();
        assertEq(
            pending.platformBps, 0, "the last good one (all zero) is the one waiting; a refused one leaves it alone"
        );
        assertEq(pending.keyBps, 0);
    }

    function test_aRefusedProposalLeavesTheWaitingOneAndItsNoticeAlone() public {
        _proposeSplit(700, 0, 0);
        vm.warp(T0 + 5 days);
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.BadSplit.selector);
        sales.proposeSplit(_split(2000, 0, 0));
        (, AccessSales.Split memory pending, uint64 at) = sales.currentSplit();
        assertEq(pending.platformBps, 700);
        assertEq(at, T0 + NOTICE);
    }

    function test_aKeyOrStoragePartNeedsItsSinkFirst() public {
        vm.startPrank(salesOwner);
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.proposeSplit(_split(500, 200, 0));
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.proposeSplit(_split(500, 0, 300));
        vm.stopPrank();
        _setSinkNow(KEYS, address(new EmptySink()));
        vm.startPrank(salesOwner);
        sales.proposeSplit(_split(500, 200, 0)); // the key part has its sink now
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.proposeSplit(_split(500, 200, 300)); // the storage part still has none
        vm.stopPrank();
        _setSinkNow(STORAGE, address(new EmptySink()));
        _proposeSplit(500, 200, 300);
        _applySplitAfterNotice();
        (uint16 p, uint16 k, uint16 s) = _currentSplit();
        assertEq(uint256(p) + k + s, 1000, "the target split of 3.3: 5, 2 and 3 percent");
    }

    /// @dev The sink rule is checked again when the split is applied: a sink that was taken away in the notice stops it.
    function test_aSplitIsCheckedAgainAtApplyAndRefusedWhenItsSinkWasTakenAway() public {
        address keySink = address(new EmptySink());
        _setSinkNow(KEYS, keySink);
        _proposeSplit(500, 200, 0); // the key part is allowed: its sink is set
        vm.prank(salesOwner);
        sales.proposeSink(KEYS, address(0)); // allowed: the key part in force is still zero
        vm.warp(vm.getBlockTimestamp() + NOTICE);
        vm.startPrank(salesOwner);
        sales.applySink(KEYS);
        assertEq(sales.sinkOf(KEYS), address(0));
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.applySplit();
        vm.stopPrank();
        (uint16 p, uint16 k,) = _currentSplit();
        assertEq(p, 500);
        assertEq(k, 0, "nothing was applied");
        (, AccessSales.Split memory pending,) = sales.currentSplit();
        assertEq(pending.keyBps, 200, "and the proposal still waits: the owner sets a sink again");
        _setSinkNow(KEYS, keySink);
        vm.prank(salesOwner);
        sales.applySplit();
        (, k,) = _currentSplit();
        assertEq(k, 200);
    }

    function test_theSplitCanBeChangedWhilePaused() public {
        vm.prank(salesOwner);
        sales.pause();
        _proposeSplit(600, 0, 0);
        _applySplitAfterNotice();
        (uint16 p,,) = _currentSplit();
        assertEq(p, 600);
    }

    /// @dev A renewal is a sale: it pays the split in force when it is pulled, not the one of the first sign-up.
    function test_aRenewalIsASaleAndPaysTheSplitInForceThen() public {
        vm.prank(founderA);
        sales.setSubscription(planA, 8 * uint64(D));
        _fund(alice, 100 * D);
        vm.prank(alice);
        sales.subscribe(planA, 8 * D, 500);
        assertEq(sales.poolOf(PLATFORM), 400_000);
        _proposeSplit(1000, 0, 0);
        vm.warp(T0 + NOTICE);
        vm.prank(salesOwner);
        sales.applySplit();
        vm.warp(T0 + 28 days);
        sales.renew(planA, alice);
        assertEq(sales.poolOf(PLATFORM), 400_000 + 800_000);
    }

    // ================================================== the sinks ======================================================

    function test_aSinkWaitsFourteenDaysAndASweepGoesToWhoeverIsSetWhenItIsCalled() public {
        uint32 n = _publish(4 * uint64(D), 0);
        address first = makeAddr("firstSink");
        address second = makeAddr("secondSink");
        _setSinkNow(PLATFORM, first);
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        _buy(alice, n);
        vm.expectEmit(address(sales));
        emit AccessSales.SinkProposed(PLATFORM, second, uint64(t + NOTICE));
        vm.prank(salesOwner);
        sales.proposeSink(PLATFORM, second);
        (address pendingSink, uint64 due) = _sinkDue(PLATFORM);
        assertEq(pendingSink, second);
        assertEq(due, t + NOTICE);
        assertEq(sales.sinkOf(PLATFORM), first, "the old sink until it is applied");
        vm.warp(t + NOTICE - 1);
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applySink(PLATFORM);
        assertEq(sales.sweep(PLATFORM), 200_000);
        assertEq(usd.balanceOf(first), 200_000, "swept inside the notice: to the sink in force");
        _buy(bob, n);
        vm.warp(t + NOTICE);
        vm.expectEmit(address(sales));
        emit AccessSales.SinkApplied(PLATFORM, second);
        vm.prank(salesOwner);
        sales.applySink(PLATFORM);
        assertEq(sales.sweep(PLATFORM), 200_000);
        assertEq(usd.balanceOf(second), 200_000, "swept after it: to the new sink");
        assertEq(usd.balanceOf(first), 200_000);
        (pendingSink, due) = _sinkDue(PLATFORM);
        assertEq(pendingSink, address(0));
        assertEq(due, 0, "nothing waits any more");
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applySink(PLATFORM);
    }

    function test_theBucketsHaveNoSinkAtLaunchAndKeepWhatIsInThemSafely() public {
        uint32 n = _publish(4 * uint64(D), 0);
        _buy(alice, n);
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.sweep(PLATFORM);
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.sweep(KEYS);
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.sweep(STORAGE);
        assertEq(sales.poolOf(PLATFORM), 200_000);
        _setSinkNow(PLATFORM, makeAddr("sink"));
        assertEq(sales.sweep(PLATFORM), 200_000);
    }

    function test_aKeyOrStorageSinkMustBeAContractAndNoSinkMayBeThisContractOrTheDollar() public {
        address eoa = makeAddr("eoa");
        AccessSales.Bucket[3] memory all = [PLATFORM, KEYS, STORAGE];
        vm.startPrank(salesOwner);
        for (uint256 i; i < all.length; ++i) {
            vm.expectRevert(AccessSales.BadAddress.selector);
            sales.proposeSink(all[i], address(sales));
            vm.expectRevert(AccessSales.BadAddress.selector);
            sales.proposeSink(all[i], address(usd));
            if (all[i] == PLATFORM) {
                sales.proposeSink(all[i], eoa); // Creaton's own part may go to any address
            } else {
                vm.expectRevert(AccessSales.BadAddress.selector);
                sales.proposeSink(all[i], eoa); // the networks' pay-in is a contract
                sales.proposeSink(all[i], address(new EmptySink()));
            }
        }
        vm.stopPrank();
    }

    function test_aKeyOrStorageSinkCannotBeZeroedWhileItsPartIsSetAndAPlatformSinkCan() public {
        _setSinkNow(KEYS, address(new EmptySink()));
        _setSinkNow(STORAGE, address(new EmptySink()));
        _setSinkNow(PLATFORM, makeAddr("sink"));
        _proposeSplit(500, 200, 300);
        _applySplitAfterNotice();
        vm.startPrank(salesOwner);
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.proposeSink(KEYS, address(0));
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.proposeSink(STORAGE, address(0));
        sales.proposeSink(PLATFORM, address(0)); // its bucket just keeps what it has
        vm.stopPrank();
        // A part set to zero frees its sink.
        _proposeSplit(500, 0, 300);
        _applySplitAfterNotice();
        vm.prank(salesOwner);
        sales.proposeSink(KEYS, address(0));
    }

    function test_aProposedSinkOfZeroShowsItselfAndTakesTheSinkAwayAfterTheNotice() public {
        address sink = makeAddr("sink");
        _setSinkNow(PLATFORM, sink);
        vm.prank(salesOwner);
        sales.proposeSink(PLATFORM, address(0));
        (address s, uint64 due) = _sinkDue(PLATFORM);
        assertEq(s, address(0));
        assertGt(due, 0, "a pending zero is told apart from nothing pending by its time");
        vm.warp(vm.getBlockTimestamp() + NOTICE);
        vm.prank(salesOwner);
        sales.applySink(PLATFORM);
        assertEq(sales.sinkOf(PLATFORM), address(0));
    }

    function test_theBucketsAreIndependentAndANewerProposalReplacesOnlyItsOwn() public {
        address k = address(new EmptySink());
        address p1 = makeAddr("p1");
        address p2 = makeAddr("p2");
        vm.startPrank(salesOwner);
        sales.proposeSink(PLATFORM, p1);
        vm.warp(T0 + 3 days);
        sales.proposeSink(KEYS, k);
        vm.warp(T0 + 5 days);
        sales.proposeSink(PLATFORM, p2); // replaces p1, restarts the notice
        (address s, uint64 due) = _sinkDue(PLATFORM);
        assertEq(s, p2);
        assertEq(due, T0 + 5 days + NOTICE);
        vm.warp(T0 + 3 days + NOTICE);
        sales.applySink(KEYS); // the key sink's own notice is its own
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applySink(PLATFORM);
        vm.stopPrank();
        assertEq(sales.sinkOf(KEYS), k);
        assertEq(sales.sinkOf(PLATFORM), address(0));
    }

    function test_applyingASinkNeedsAProposalForThatBucket() public {
        vm.startPrank(salesOwner);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applySink(PLATFORM);
        sales.proposeSink(KEYS, address(new EmptySink()));
        vm.warp(T0 + NOTICE);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applySink(PLATFORM);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.applySink(STORAGE);
        sales.applySink(KEYS);
        vm.stopPrank();
    }

    function test_theOwnerCannotPointASinkAtTheContractEvenAfterTheNoticeBecauseItIsRefusedWhenProposed() public {
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.BadAddress.selector);
        sales.proposeSink(PLATFORM, address(sales));
        (address s, uint64 due) = _sinkDue(PLATFORM);
        assertEq(s, address(0));
        assertEq(due, 0);
    }

    // ================================================== the owner's key ================================================

    function test_theKeyChangesHandsOnlyWhenTheNewOwnerAccepts() public {
        vm.expectEmit(address(sales));
        emit AccessSales.OwnerProposed(salesOwner, alice);
        vm.prank(salesOwner);
        sales.transferOwner(alice);
        assertEq(sales.owner(), salesOwner, "offered is not handed over");
        assertEq(sales.pendingOwner(), alice);
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.pause(); // the one it was offered to is not the owner yet
        vm.prank(salesOwner);
        sales.pause(); // and the owner still is
        vm.prank(bob);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.acceptOwner(); // nobody else can take it
        vm.expectEmit(address(sales));
        emit AccessSales.OwnerChanged(salesOwner, alice);
        vm.prank(alice);
        sales.acceptOwner();
        assertEq(sales.owner(), alice);
        assertEq(sales.pendingOwner(), address(0));
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.unpause();
        vm.prank(alice);
        sales.unpause();
        vm.prank(alice);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.acceptOwner(); // an accepted offer is spent
    }

    function test_anOfferToAnAddressNobodyHoldsIsHarmlessAndCanBeReplacedOrWithdrawn() public {
        vm.startPrank(salesOwner);
        sales.transferOwner(makeAddr("typo"));
        assertEq(sales.owner(), salesOwner);
        sales.transferOwner(alice); // a newer offer replaces it
        vm.stopPrank();
        vm.prank(makeAddr("typo"));
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.acceptOwner();
        vm.prank(salesOwner);
        sales.transferOwner(address(0)); // withdrawn
        assertEq(sales.pendingOwner(), address(0));
        vm.prank(alice);
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.acceptOwner();
        // nobody can accept "no offer": the zero address never calls, and a caller is never matched against zero.
        vm.prank(address(0));
        vm.expectRevert(AccessSales.NothingPending.selector);
        sales.acceptOwner();
        assertEq(sales.owner(), salesOwner);
    }

    function test_theNewOwnerHoldsEveryPowerAndTheOldOneNone() public {
        vm.prank(salesOwner);
        sales.transferOwner(alice);
        vm.prank(alice);
        sales.acceptOwner();
        vm.startPrank(salesOwner);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.proposeSplit(_split(100, 0, 0));
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.proposeSink(PLATFORM, bob);
        vm.expectRevert(AccessSales.NotOwner.selector);
        sales.transferOwner(salesOwner);
        vm.stopPrank();
        vm.startPrank(alice);
        sales.proposeSplit(_split(100, 0, 0));
        sales.proposeSink(PLATFORM, bob);
        sales.transferOwner(bob);
        vm.stopPrank();
    }

    // ================================================== pause ==========================================================

    /// @dev "Pause keeps `hasAccess` and `claim`": what people paid for keeps opening and what creators earned can be sent.
    function test_aPauseKeepsHasAccessClaimSweepAndEveryPriceChange() public {
        _back(treasuryA, carol, 100 * D); // the pot has a holder, so a claim can go in
        uint32 n = _publish(4 * uint64(D), 0);
        uint32 free = _publish(0, FREE);
        _setSinkNow(PLATFORM, makeAddr("sink"));
        _buy(alice, n);
        vm.prank(founderA);
        sales.setPassPrices(planA, 20 * uint64(D), 0, 0);
        vm.prank(founderA);
        sales.setSubscription(planA, 8 * uint64(D));
        _fund(bob, 100 * D);
        vm.prank(bob);
        sales.subscribe(planA, 8 * D, 500);
        vm.prank(salesOwner);
        sales.pause();

        assertTrue(sales.hasAccess(alice, sales.itemId(planA, n)), "bought");
        assertTrue(sales.hasAccess(bob, sales.itemId(planA, n)), "subscribed");
        assertTrue(sales.hasAccess(dave, sales.itemId(planA, free)), "free");
        assertTrue(sales.hasAccess(founderA, sales.itemId(planA, n)), "the seller");
        assertFalse(sales.hasAccess(dave, sales.itemId(planA, n)));

        assertEq(sales.sweep(PLATFORM), 200_000 + 400_000, "sweep works");
        assertEq(sales.claim(planA), 3_800_000 + 7_600_000, "claim works: into the pot");
        _buyWhilePausedRefused(carol, n);

        // Every price change, switch and payout step of a runner keeps working.
        vm.startPrank(founderA);
        sales.setItem(planA, n, 5 * uint64(D), 0);
        sales.setPassPrices(planA, 25 * uint64(D), 40 * uint64(D), 0);
        sales.setSubscription(planA, 9 * uint64(D));
        sales.setPeriodBackersFree(planA, false);
        sales.proposePayout(planA, makeAddr("payee"));
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + 7 days);
        vm.prank(founderA);
        sales.applyPayout(planA);
        // A subscriber's own switches keep working too.
        vm.startPrank(bob);
        sales.cancel(planA);
        sales.resume(planA, uint64(9 * D));
        sales.setMaxPrice(planA, uint64(10 * D));
        vm.stopPrank();
        // What people may not do: publish, buy, subscribe, gift, renew.
        vm.prank(founderA);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.publishItem(planA, 2, 0, FREE, _lock(planA, 2), _list(planA, 2));
    }

    function _buyWhilePausedRefused(address who, uint32 n) internal {
        _fund(who, 10 * D);
        vm.startPrank(who);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.buyItem(planA, n, who, type(uint256).max, 10_000);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.buyPass(planA, SO_FAR, who, type(uint256).max, 10_000);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.subscribe(planA, type(uint256).max, 10_000);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.giftMonths(planA, who, 1, type(uint256).max, 10_000);
        vm.stopPrank();
    }

    // ================================================== a Pair-run plan ================================================

    /// @dev A plan with items 0 (4.00) and 1 (6.00), three pass prices (20, 40, 80) and a monthly 8.00, set by its single
    /// runner, then handed to a real Pair of founderA and bob.
    function _pairPlan() internal returns (address pair) {
        _publish(4 * uint64(D), 0);
        _publish(6 * uint64(D), BACKERS);
        vm.startPrank(founderA);
        sales.setPassPrices(planA, 20 * uint64(D), 40 * uint64(D), 80 * uint64(D));
        sales.setSubscription(planA, 8 * uint64(D));
        vm.stopPrank();
        pair = _makePair(planA, treasuryA, founderA, bob);
        assertEq(treasuryA.runner(), pair);
    }

    function _queuedKind() internal view returns (uint8 kind) {
        (,,, kind,,,) = sales.queued(planA);
    }

    function _queuedDue() internal view returns (uint64 due) {
        (due,,,,,,) = sales.queued(planA);
    }

    function _item(uint32 n) internal view returns (uint64 price, uint8 flags) {
        (, price, flags) = sales.itemOf(planA, n);
    }

    function _passes() internal view returns (uint64 a, uint64 b, uint64 c) {
        return sales.passPricesOf(planA);
    }

    function _subPrice() internal view returns (uint64 price, uint64 pending, uint64 pendingAt) {
        return sales.effectivePrice(planA);
    }

    /// @dev "A real Pair as seller: one signer cannot lower a price or flag free before 14 days and the other cancels."
    /// The dump: signer B drops the post's price to the minimum and buys it from another address.
    function test_aSignerCannotDumpAnItemsPriceBeforeFourteenDaysAndTheOtherCancels() public {
        _pairPlan();
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.expectEmit(address(sales));
        emit AccessSales.ChangeQueued(planA, Q_ITEM, 0, uint64(t + NOTICE));
        vm.prank(bob);
        sales.setItem(planA, 0, MIN, 0);
        (uint64 price,) = _item(0);
        assertEq(price, 4 * D, "nothing changed at once");
        (uint64 due, uint64 seat, uint32 target, uint8 kind, uint64 a, uint64 b,) = sales.queued(planA);
        assertEq(due, t + NOTICE);
        assertEq(seat, treasuryA.agentEpoch());
        assertEq(target, 0);
        assertEq(kind, Q_ITEM);
        assertEq(a, MIN);
        assertEq(b, 0);
        // The buy at the dumped price is refused: the price is still 4.00.
        _fund(carol, 10 * D);
        vm.prank(carol);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.buyItem(planA, 0, carol, MIN, 10_000);
        vm.warp(t + NOTICE - 1);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyQueued(planA);
        // The other signer sees it in time and cancels.
        vm.expectEmit(address(sales));
        emit AccessSales.ChangeCancelled(planA, founderA);
        vm.prank(founderA);
        sales.cancelPending(planA);
        assertEq(_queuedKind(), 0);
        vm.warp(t + NOTICE);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyQueued(planA);
        (price,) = _item(0);
        assertEq(price, 4 * D, "still 4.00 after the notice: the dump never happened");
    }

    function test_aChangeNobodyCancelsAppliesAtTheSecondTheNoticeRunsOutByAnyoneAndNotBefore() public {
        _pairPlan();
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.prank(bob);
        sales.setItem(planA, 0, MIN, 0);
        vm.warp(t + NOTICE - 1);
        vm.prank(carol);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyQueued(planA);
        vm.warp(t + NOTICE);
        vm.expectEmit(address(sales));
        emit AccessSales.ItemChanged(planA, 0, MIN, 0);
        vm.prank(carol); // a stranger may apply it: the notice was the safeguard
        sales.applyQueued(planA);
        (uint64 price,) = _item(0);
        assertEq(price, MIN);
        assertEq(_queuedKind(), 0, "and it is spent");
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyQueued(planA);
    }

    function test_aSignerCannotFlagAnItemFreeBeforeFourteenDays() public {
        _pairPlan();
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.prank(bob);
        sales.setItem(planA, 0, 4 * uint64(D), FREE);
        (, uint8 flags) = _item(0);
        assertEq(flags, 0);
        assertFalse(sales.hasAccess(dave, sales.itemId(planA, 0)), "not free yet");
        vm.warp(t + NOTICE - 1);
        assertFalse(sales.hasAccess(dave, sales.itemId(planA, 0)));
        vm.prank(founderA);
        sales.cancelPending(planA);
        vm.warp(t + NOTICE);
        assertFalse(sales.hasAccess(dave, sales.itemId(planA, 0)), "cancelled: it never opens");
    }

    function test_aSignerCannotDumpThePassPricesBeforeFourteenDays() public {
        _pairPlan();
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.prank(bob);
        sales.setPassPrices(planA, 20 * uint64(D), 40 * uint64(D), MIN); // "forever" for 0.10
        (uint64 s, uint64 y, uint64 f) = _passes();
        assertEq(f, 80 * D, "still 80.00");
        assertEq(_queuedKind(), Q_PASSES);
        _fund(carol, 100 * D);
        vm.prank(carol);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.buyPass(planA, FOREVER, carol, MIN, 10_000);
        vm.prank(founderA);
        sales.cancelPending(planA);
        vm.warp(t + NOTICE);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyQueued(planA);
        (s, y, f) = _passes();
        assertEq(f, 80 * D);
        assertEq(s + y, 60 * D);
    }

    function test_aSignerCannotLowerTheMonthlyPriceBeforeFourteenDays() public {
        _pairPlan();
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.prank(bob);
        sales.setSubscription(planA, MIN);
        (uint64 price, uint64 pending,) = _subPrice();
        assertEq(price, 8 * D);
        assertEq(pending, 0);
        assertEq(_queuedKind(), Q_SUB);
        _fund(carol, 100 * D);
        vm.prank(carol);
        vm.expectRevert(AccessSales.PriceAboveMax.selector);
        sales.subscribe(planA, MIN, 10_000);
        vm.warp(t + NOTICE);
        sales.applyQueued(planA);
        (price,,) = _subPrice();
        assertEq(price, MIN);
        vm.prank(carol);
        sales.subscribe(planA, MIN, 10_000);
    }

    function test_aSignerCannotOfferANewPassOrTheSubscriptionOrOpenAPostBeforeFourteenDays() public {
        // A plan with nothing on offer yet.
        _publish(4 * uint64(D), NOT_FOR_SALE);
        _makePair(planA, treasuryA, founderA, bob);
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.startPrank(bob);
        sales.setPassPrices(planA, 20 * uint64(D), 0, 0); // a new offer
        (uint64 s,,) = _passes();
        assertEq(s, 0, "not offered yet");
        sales.setSubscription(planA, 8 * uint64(D)); // replaces it in the one queue
        (uint64 price,,) = _subPrice();
        assertEq(price, 0);
        assertEq(_queuedKind(), Q_SUB);
        sales.setItem(planA, 0, 4 * uint64(D), 0); // opening a post for sale: replaces it again
        uint8 flags;
        (price, flags) = _item(0);
        assertEq(price, 4 * D);
        assertEq(flags, NOT_FOR_SALE, "still closed");
        assertEq(_queuedKind(), Q_ITEM);
        vm.stopPrank();
        _fund(carol, 10 * D);
        vm.prank(carol);
        vm.expectRevert(AccessSales.NotForSale.selector);
        sales.buyItem(planA, 0, carol, type(uint256).max, 10_000);
        vm.warp(t + NOTICE);
        sales.applyQueued(planA);
        vm.prank(carol);
        sales.buyItem(planA, 0, carol, 4 * D, 10_000);
    }

    /// @dev What a signer may do at once: the safe direction, and nothing in the queue.
    function test_aSignerActsAtOnceInTheSafeDirection() public {
        _pairPlan();
        vm.startPrank(bob);
        sales.setItem(planA, 0, 5 * uint64(D), 0); // a higher price
        sales.setItem(planA, 1, 6 * uint64(D), NOT_FOR_SALE | BACKERS); // not for sale
        sales.setPassPrices(planA, 25 * uint64(D), 0, 90 * uint64(D)); // higher, off, higher
        vm.stopPrank();
        assertEq(_queuedKind(), 0, "nothing waits");
        (uint64 price,) = _item(0);
        assertEq(price, 5 * D);
        (, uint8 flags) = _item(1);
        assertEq(flags, NOT_FOR_SALE | BACKERS);
        (uint64 s, uint64 y, uint64 f) = _passes();
        assertEq(s, 25 * D);
        assertEq(y, 0);
        assertEq(f, 90 * D);
        vm.startPrank(founderA);
        sales.setItem(planA, 1, 0, 0); // no price: off
        sales.setSubscription(planA, 0); // off
        vm.stopPrank();
        assertEq(_queuedKind(), 0);
        (price,,) = _subPrice();
        assertEq(price, 0);
        (price,) = _item(1);
        assertEq(price, 0);
    }

    function test_aSignersRiseOfTheMonthlyPriceIsTheSameRiseTheRunnerWouldMake() public {
        _pairPlan();
        vm.prank(bob);
        sales.setSubscription(planA, 10 * uint64(D));
        (uint64 price, uint64 pending, uint64 pendingAt) = _subPrice();
        assertEq(price, 8 * D, "a rise waits its own 14 days for everyone");
        assertEq(pending, 10 * D);
        assertEq(pendingAt, vm.getBlockTimestamp() + NOTICE);
        assertEq(_queuedKind(), 0, "and it is not a queued change");
    }

    /// @dev A change of passes mixes directions: the raise and the switch-off are written at once, only the cut waits, and
    /// what is not part of the change is marked `KEEP` so that applying it later never rewrites a price someone changed since.
    function test_aMixedPassChangeWritesTheSafePartsNowAndQueuesOnlyTheCut() public {
        _pairPlan();
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.prank(bob);
        sales.setPassPrices(planA, 30 * uint64(D), 10 * uint64(D), 0); // raise, cut, off
        (uint64 s, uint64 y, uint64 f) = _passes();
        assertEq(s, 30 * D, "raised at once");
        assertEq(y, 40 * D, "the cut waits");
        assertEq(f, 0, "switched off at once");
        (uint64 due,,, uint8 kind, uint64 a, uint64 b, uint64 c) = sales.queued(planA);
        assertEq(due, t + NOTICE);
        assertEq(kind, Q_PASSES);
        assertEq(a, KEEP);
        assertEq(b, 10 * D);
        assertEq(c, KEEP);
        // The other signer raises "so far" again at once (nothing in it is a cut, so the waiting change is left alone);
        // applying the queued cut later touches neither it nor the switched-off pass.
        vm.prank(founderA);
        sales.setPassPrices(planA, 35 * uint64(D), 40 * uint64(D), 0);
        assertEq(_queuedKind(), Q_PASSES, "still waiting");
        vm.warp(t + NOTICE);
        sales.applyQueued(planA);
        (s, y, f) = _passes();
        assertEq(s, 35 * D, "not rewritten");
        assertEq(y, 10 * D, "the cut applied");
        assertEq(f, 0, "not rewritten");
    }

    function test_aSignerMayPublishOnlyAPostThatIsClosedAndBackersMayStillGetItFree() public {
        _makePair(planA, treasuryA, founderA, bob);
        vm.startPrank(bob);
        assertEq(sales.publishItem(planA, 0, 4 * uint64(D), NOT_FOR_SALE, _lock(planA, 0), _list(planA, 0)), 0); // priced, but not for sale
        assertEq(sales.publishItem(planA, 1, 0, BACKERS, _lock(planA, 1), _list(planA, 1)), 1); // no price: not sold alone, backers get it
        assertEq(
            sales.publishItem(planA, 2, 4 * uint64(D), NOT_FOR_SALE | BACKERS, _lock(planA, 2), _list(planA, 2)), 2
        );
        vm.expectRevert(AccessSales.NeedsNotice.selector);
        sales.publishItem(planA, 3, 4 * uint64(D), 0, _lock(planA, 3), _list(planA, 3)); // for sale: that is a new offer
        vm.expectRevert(AccessSales.NeedsNotice.selector);
        sales.publishItem(planA, 3, 0, FREE, _lock(planA, 3), _list(planA, 3)); // free: gives it away
        vm.expectRevert(AccessSales.NeedsNotice.selector);
        sales.publishItem(planA, 3, 4 * uint64(D), FREE | NOT_FOR_SALE, _lock(planA, 3), _list(planA, 3)); // free wins over not for sale
        vm.stopPrank();
        assertEq(sales.itemCount(planA), 3, "nothing got in");
        // The runner's own rules are untouched: after the Pair hands over to one person, anything goes.
    }

    function test_aBatchWithOneOpenPostIsRefusedWholeForASigner() public {
        _makePair(planA, treasuryA, founderA, bob);
        AccessSales.ItemIn[] memory ins = new AccessSales.ItemIn[](3);
        ins[0] = _itemIn(4 * uint64(D), NOT_FOR_SALE);
        ins[1] = _itemIn(0, BACKERS);
        ins[2] = _itemIn(4 * uint64(D), 0); // the open one, last
        vm.prank(bob);
        vm.expectRevert(AccessSales.NeedsNotice.selector);
        sales.publishItems(planA, 0, ins);
        assertEq(sales.itemCount(planA), 0);
        AccessSales.ItemIn[] memory closed = new AccessSales.ItemIn[](2);
        closed[0] = ins[0];
        closed[1] = ins[1];
        vm.prank(founderA);
        assertEq(sales.publishItems(planA, 0, closed), 0);
        assertEq(sales.itemCount(planA), 2);
    }

    function test_aClosedPostIsOpenedForSaleByAQueuedChangeAndSellsAfterTheNotice() public {
        _makePair(planA, treasuryA, founderA, bob);
        vm.prank(bob);
        sales.publishItem(planA, 0, 4 * uint64(D), NOT_FOR_SALE, _lock(planA, 0), _list(planA, 0));
        vm.prank(bob);
        sales.setItem(planA, 0, 4 * uint64(D), 0);
        vm.warp(vm.getBlockTimestamp() + NOTICE);
        sales.applyQueued(planA);
        _buy(alice, 0);
        assertTrue(sales.hasAccess(alice, sales.itemId(planA, 0)));
    }

    function test_eitherSignerMayCancelWhateverTheOtherQueuedAndAStrangerMayNot() public {
        _pairPlan();
        address[2] memory signers = [founderA, bob];
        for (uint256 i; i < 2; ++i) {
            vm.prank(signers[i]);
            sales.setItem(planA, 0, MIN, 0);
            vm.prank(carol);
            vm.expectRevert(AccessSales.NotSeller.selector);
            sales.cancelPending(planA);
            vm.prank(signers[1 - i]);
            sales.cancelPending(planA);
            assertEq(_queuedKind(), 0);
            vm.prank(signers[1 - i]);
            vm.expectRevert(AccessSales.NothingQueued.selector);
            sales.cancelPending(planA);
        }
        // The queuer may cancel it too.
        vm.prank(bob);
        sales.setItem(planA, 0, MIN, 0);
        vm.prank(bob);
        sales.cancelPending(planA);
        assertEq(_queuedKind(), 0);
    }

    function test_aNewerQueuedChangeReplacesTheOlderOneAndRestartsTheNotice() public {
        _pairPlan();
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.prank(bob);
        sales.setItem(planA, 0, MIN, 0);
        vm.warp(t + 10 days);
        vm.prank(bob);
        sales.setItem(planA, 1, MIN, 0);
        (uint64 due,, uint32 target,,,,) = sales.queued(planA);
        assertEq(due, t + 10 days + NOTICE);
        assertEq(target, 1, "the first change is gone");
        vm.warp(t + NOTICE);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyQueued(planA);
        vm.warp(t + 10 days + NOTICE);
        sales.applyQueued(planA);
        (uint64 price,) = _item(0);
        assertEq(price, 4 * D, "item 0 never changed");
        (price,) = _item(1);
        assertEq(price, MIN);
    }

    function test_aSignerOfTheOtherPlansPairOrAStrangerCannotQueueAnything() public {
        _pairPlan();
        vm.startPrank(carol);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setItem(planA, 0, MIN, 0);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setPassPrices(planA, MIN, MIN, MIN);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setSubscription(planA, MIN);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.publishItem(planA, 2, 0, NOT_FOR_SALE, _lock(planA, 2), _list(planA, 2));
        vm.stopPrank();
        // A signer of plan A's Pair has no power over plan B.
        vm.prank(bob);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.publishItem(planB, 0, 0, NOT_FOR_SALE, _lock(planB, 0), _list(planB, 0));
        // The Pair itself calls the Treasury or the Launcher only, so it never arrives here as `msg.sender`.
        address pair = treasuryA.runner();
        vm.prank(founderA);
        vm.expectRevert(Pair.BadTarget.selector);
        Pair(pair).propose(address(sales), abi.encodeCall(sales.setItem, (planA, 0, MIN, 0)));
    }

    function test_aSignerCannotSetAPayoutAddressAndTheMoneyGoesToThePot() public {
        _back(treasuryA, carol, 100 * D);
        _pairPlan();
        vm.prank(bob);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.proposePayout(planA, bob);
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.applyPayout(planA);
        _buy(alice, 0);
        _buy(dave, 0);
        uint256 potBefore = usd.balanceOf(address(treasuryA));
        sales.claim(planA);
        assertEq(usd.balanceOf(address(treasuryA)) - potBefore, 7_600_000);
        assertEq(usd.balanceOf(bob), 0);
    }

    /// @dev A queued change counts only in the runner seat it was queued in: after the Pair hands over, it is dead.
    function test_aQueuedChangeDiesWithTheSeatItWasQueuedIn() public {
        address pair = _pairPlan();
        uint256 t = vm.getBlockTimestamp(); // read by a cheatcode: the compiler may not move a plain read past `vm.warp`
        vm.prank(bob);
        sales.setItem(planA, 0, MIN, 0);
        // Both signers hand the seat to carol.
        bytes memory call = abi.encodeCall(treasuryA.handOver, (carol, false));
        vm.prank(founderA);
        Pair(pair).propose(address(treasuryA), call);
        vm.prank(bob);
        Pair(pair).confirm(address(treasuryA), call, 0);
        vm.prank(carol);
        treasuryA.takeSeat();
        assertEq(treasuryA.runner(), carol);
        vm.warp(t + NOTICE);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyQueued(planA);
        (uint64 price,) = _item(0);
        assertEq(price, 4 * D, "the old Pair's cut never applies");
        assertEq(_queuedKind(), Q_ITEM, "it is still shown, and dead");
        // The new runner clears it, and acts at once on their own: a single runner has no queue.
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.setItem(planA, 0, MIN, 0);
        vm.prank(carol);
        sales.cancelPending(planA);
        assertEq(_queuedKind(), 0);
        vm.prank(carol);
        sales.setItem(planA, 0, MIN, FREE);
        assertEq(_queuedKind(), 0);
        (price,) = _item(0);
        assertEq(price, MIN);
    }

    function test_aSingleRunnerLowersAndFlagsFreeAtOnceWithNoQueue() public {
        _publish(4 * uint64(D), 0);
        vm.startPrank(founderA);
        sales.setItem(planA, 0, MIN, FREE);
        sales.setPassPrices(planA, MIN, MIN, MIN);
        sales.setSubscription(planA, MIN);
        vm.stopPrank();
        (uint64 price, uint8 flags) = _item(0);
        assertEq(price, MIN);
        assertEq(flags, FREE);
        (uint64 s, uint64 y, uint64 f) = _passes();
        assertEq(s + y + f, 3 * MIN);
        (price,,) = _subPrice();
        assertEq(price, MIN);
        assertEq(_queuedKind(), 0);
        vm.prank(founderA);
        assertEq(
            sales.publishItem(planA, 1, 4 * uint64(D), 0, _lock(planA, 1), _list(planA, 1)),
            1,
            "and publishes an open post"
        );
    }

    function test_eitherSignerSwitchesTheBackersPeriodSwitchAtOnce() public {
        _pairPlan();
        vm.prank(bob);
        sales.setPeriodBackersFree(planA, false);
        assertFalse(sales.periodBackersFree(planA));
        vm.prank(founderA);
        sales.setPeriodBackersFree(planA, true);
        assertTrue(sales.periodBackersFree(planA));
    }

    function test_aPauseDoesNotStopTheQueueAndAPausedPlanStillTakesASignersCancel() public {
        _pairPlan();
        vm.prank(bob);
        sales.setItem(planA, 0, MIN, 0);
        vm.prank(salesOwner);
        sales.pause();
        vm.prank(founderA);
        sales.cancelPending(planA);
        vm.prank(bob);
        sales.setItem(planA, 0, MIN, 0);
        vm.warp(vm.getBlockTimestamp() + NOTICE);
        sales.applyQueued(planA);
        (uint64 price,) = _item(0);
        assertEq(price, MIN);
    }

    function test_aSignersPowersNeedTheLauncherToVouchForThePair() public {
        // A runner that answers `first()` as alice is not a Pair unless the Launcher made it.
        HostilePlan h = new HostilePlan(address(usd));
        PlanAccess pa = new PlanAccess(ILauncherPlans(address(h)), MONTH);
        AccessSales s =
            new AccessSales(ILauncherPlans(address(h)), pa, salesOwner, AccessSales.Split(500, 0, 0), _noSinks());
        bytes32 key = h.KEY();
        h.set(address(h), false, false, false); // the plan is its own runner and answers as a Pair
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        s.publishItem(key, 0, 0, NOT_FOR_SALE, _lock(key, 0), _list(key, 0));
        h.setPair(address(h), alice, bob, false); // now the Launcher vouches for it
        vm.prank(alice);
        assertEq(s.publishItem(key, 0, 0, NOT_FOR_SALE, _lock(key, 0), _list(key, 0)), 0);
        vm.prank(bob);
        assertEq(s.publishItem(key, 1, 0, NOT_FOR_SALE, _lock(key, 1), _list(key, 1)), 1);
        vm.prank(carol);
        vm.expectRevert(AccessSales.NotSeller.selector);
        s.publishItem(key, 2, 0, NOT_FOR_SALE, _lock(key, 2), _list(key, 2));
    }

    // ================================================== guards found missing by mutation ==============================
    // Each of these fails when the one line it names is taken out of AccessSales.sol (checked by hand, see the report).

    /// @dev `applyQueued` on an empty queue. After a hand-over the seat check hides a missing `due == 0` check; on a plan
    /// that was never handed over (epoch 0, stored seat 0) only the check itself stands between a stranger and a zeroed
    /// record that would fall into the last branch and switch the subscription off.
    function test_guard_applyQueuedOnAnEmptyQueueIsRefused() public {
        vm.prank(founderA);
        sales.setSubscription(planA, 8 * uint64(D)); // one runner, no Pair, epoch 0: nothing is ever queued
        assertEq(_queuedKind(), 0);
        vm.prank(dave);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyQueued(planA);
        (uint64 price,,) = _subPrice();
        assertEq(price, 8 * D, "the monthly price stands");
    }

    /// @dev A pass change that cuts only "so far" leaves the year price out of it: the `KEEP` marker must not be written.
    function test_guard_aMiddlePassPriceThatIsNotPartOfTheChangeIsKept() public {
        _pairPlan();
        uint256 t = vm.getBlockTimestamp();
        vm.prank(bob);
        sales.setPassPrices(planA, 10 * uint64(D), 40 * uint64(D), 80 * uint64(D)); // cut "so far" only
        (uint64 due,,, uint8 kind, uint64 a, uint64 b, uint64 c) = sales.queued(planA);
        assertEq(due, t + NOTICE);
        assertEq(kind, Q_PASSES);
        assertEq(a, 10 * D);
        assertEq(b, KEEP);
        assertEq(c, KEEP);
        vm.warp(t + NOTICE);
        sales.applyQueued(planA);
        (uint64 s, uint64 y, uint64 f) = _passes();
        assertEq(s, 10 * D, "the cut applied");
        assertEq(y, 40 * D, "the year price is untouched");
        assertEq(f, 80 * D, "the forever price is untouched");
    }

    /// @dev The sink is checked again when it is applied, against the split in force by then: with the key sink proposed
    /// away while the key part was still zero, and the key part raised in the meantime, applying the sink must refuse.
    function test_guard_applySinkChecksTheSplitAgain() public {
        _setSinkNow(KEYS, address(new EmptySink()));
        vm.startPrank(salesOwner);
        sales.proposeSink(KEYS, address(0)); // allowed: the key part in force is zero
        sales.proposeSplit(_split(500, 200, 0)); // allowed: the key sink is still set
        vm.stopPrank();
        vm.warp(vm.getBlockTimestamp() + NOTICE);
        vm.startPrank(salesOwner);
        sales.applySplit();
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.applySink(KEYS);
        vm.stopPrank();
        assertTrue(sales.sinkOf(KEYS) != address(0), "the sink stays: the key keepers' part has somewhere to go");
    }

    /// @dev The sink rule reads the part of its own bucket: with unequal parts, a mix-up of the two shows.
    function test_guard_aSinkCannotBeZeroedWhileItsOwnPartIsSetAndTheOtherIsNot() public {
        _setSinkNow(KEYS, address(new EmptySink()));
        _setSinkNow(STORAGE, address(new EmptySink()));
        _proposeSplit(500, 0, 300); // only the storage part is set
        _applySplitAfterNotice();
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.proposeSink(STORAGE, address(0));
        vm.prank(salesOwner);
        sales.proposeSink(KEYS, address(0)); // the key part is zero: its sink may go
        _proposeSplit(500, 200, 0); // now only the key part is set
        _applySplitAfterNotice();
        vm.prank(salesOwner);
        vm.expectRevert(AccessSales.NoSink.selector);
        sales.proposeSink(KEYS, address(0));
        vm.prank(salesOwner);
        sales.proposeSink(STORAGE, address(0)); // the storage part is zero: its sink may go
    }

    /// @dev Pausing a paused contract, and unpausing one that is not paused, say nothing: one event per change of state.
    function test_guard_aSecondPauseOrUnpauseEmitsNothing() public {
        vm.recordLogs();
        vm.startPrank(salesOwner);
        sales.pause();
        sales.pause();
        sales.unpause();
        sales.unpause();
        vm.stopPrank();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 paused;
        uint256 unpaused;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == AccessSales.SalesPaused.selector) ++paused;
            if (logs[i].topics[0] == AccessSales.SalesUnpaused.selector) ++unpaused;
        }
        assertEq(paused, 1, "one pause event");
        assertEq(unpaused, 1, "one unpause event");
    }

    // ================================================== the rule, fuzzed ===============================================

    /// @dev For any old and new state of an item, what a signer can write at once is never cheaper for a buyer than what was
    /// there, and a call that would make it cheaper is queued whole. The cost is worked out here, independently of the contract.
    function testFuzz_aSignerNeverMakesAnItemCheaperAtOnce(
        uint64 oldPrice,
        uint8 oldFlags,
        uint64 newPrice,
        uint8 newFlags
    ) public {
        oldPrice = _validPrice(oldPrice);
        newPrice = _validPrice(newPrice);
        oldFlags = oldFlags & 7;
        newFlags = newFlags & 7;
        vm.prank(founderA);
        sales.publishItem(planA, 0, oldPrice, oldFlags, _lock(planA, 0), _list(planA, 0));
        _makePair(planA, treasuryA, founderA, bob);
        vm.prank(bob);
        sales.setItem(planA, 0, newPrice, newFlags);
        (uint64 nowPrice, uint8 nowFlags) = _item(0);
        assertGe(_cost(nowPrice, nowFlags), _cost(oldPrice, oldFlags), "never cheaper at once");
        if (_cost(newPrice, newFlags) < _cost(oldPrice, oldFlags)) {
            assertEq(_queuedKind(), Q_ITEM, "the cheaper state waits");
            assertEq(nowPrice, oldPrice);
            assertEq(nowFlags, oldFlags);
            vm.warp(vm.getBlockTimestamp() + NOTICE);
            sales.applyQueued(planA);
            (nowPrice, nowFlags) = _item(0);
            assertEq(nowPrice, newPrice);
            assertEq(nowFlags, newFlags);
        } else {
            assertEq(_queuedKind(), 0);
            assertEq(nowPrice, newPrice, "anything else is written as asked");
            assertEq(nowFlags, newFlags);
        }
    }

    function testFuzz_aSignerNeverMakesAPassOrTheSubscriptionCheaperAtOnce(
        uint64[3] memory oldP,
        uint64[3] memory newP,
        uint64 oldSub,
        uint64 newSub
    ) public {
        for (uint256 i; i < 3; ++i) {
            oldP[i] = _validPrice(oldP[i]);
            newP[i] = _validPrice(newP[i]);
        }
        (oldSub, newSub) = (_validPrice(oldSub), _validPrice(newSub));
        vm.startPrank(founderA);
        sales.setPassPrices(planA, oldP[0], oldP[1], oldP[2]);
        sales.setSubscription(planA, oldSub);
        vm.stopPrank();
        _makePair(planA, treasuryA, founderA, bob);
        vm.startPrank(bob);
        sales.setPassPrices(planA, newP[0], newP[1], newP[2]);
        (uint64 s, uint64 y, uint64 f) = _passes();
        uint64[3] memory got = [s, y, f];
        bool anyCut;
        (uint64 qa, uint64 qb, uint64 qc) = (KEEP, KEEP, KEEP);
        if (_queuedKind() == Q_PASSES) (,,,, qa, qb, qc) = sales.queued(planA);
        uint64[3] memory queuedP = [qa, qb, qc];
        for (uint256 i; i < 3; ++i) {
            assertGe(_costOfPrice(got[i]), _costOfPrice(oldP[i]), "no pass is cheaper at once");
            if (_costOfPrice(newP[i]) < _costOfPrice(oldP[i])) {
                anyCut = true;
                assertEq(got[i], oldP[i], "a cut is not written");
                assertEq(queuedP[i], newP[i], "it is queued");
            } else {
                assertEq(got[i], newP[i], "anything else is written");
                assertEq(queuedP[i], KEEP, "and is not part of what is queued");
            }
        }
        assertEq(_queuedKind() == Q_PASSES, anyCut);
        if (anyCut) sales.cancelPending(planA);
        // The subscription: a fall (or a first price) waits; a rise waits as a rise and zero is at once.
        (uint64 before,,) = _subPrice();
        sales.setSubscription(planA, newSub);
        (uint64 afterPrice,,) = _subPrice();
        assertGe(_costOfPrice(afterPrice), _costOfPrice(before), "the price in force is never lower at once");
        assertEq(_queuedKind() == Q_SUB, _costOfPrice(newSub) < _costOfPrice(before));
        vm.stopPrank();
    }

    function _validPrice(uint64 raw) internal pure returns (uint64) {
        uint64 r = raw % 4;
        if (r == 0) return 0;
        if (r == 1) return MIN;
        return uint64(bound(raw, MIN, 1_000_000_000_000));
    }
}
