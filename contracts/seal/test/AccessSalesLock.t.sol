// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {AccessSalesFixture, _lock, _list, _itemIn} from "./AccessSalesFixture.sol";

/// @notice The lock commitment of each item (docs/next-version/LOCK-AND-KEEPER.md, A1 and A5): the sha256 of the lock file
/// and of the list file, written in the same transaction as the item, so no item exists without a lock and a first-time
/// buyer can check the file they fetched. The list hash never changes; the lock hash changes only through `queueLock` and
/// `applyLock` (14 days' notice), and either Pair signer or the runner can cancel it.
///
/// Every guard test asserts the selector, the stored values and the events, never "a reverted call wrote nothing": a revert
/// undoes every write of the call whatever the production code does, so a test of that kind cannot fail and protects
/// nothing. Where the order of two checks matters the test gives both bad inputs at once, so swapping the checks changes the
/// selector. Each guard was broken once on its production line and the named test seen red (the report lists them).
contract AccessSalesLockTest is AccessSalesFixture {
    uint64 internal constant NOTICE = 14 days;
    uint64 internal constant PRICE = 4e6;
    bytes32 internal constant ZERO = bytes32(0);

    // ---- helpers

    function _stored(bytes32 plan, uint32 n) internal view returns (bytes32 lockHash, bytes32 listHash) {
        return sales.lockOf(plan, n);
    }

    function _queuedOf(bytes32 plan, uint32 n) internal view returns (bytes32 lockHash, uint64 due, uint64 seat) {
        return sales.queuedLock(plan, n);
    }

    function _put(uint32 n) internal {
        vm.prank(founderA);
        assertEq(sales.publishItem(planA, n, PRICE, 0, _lock(planA, n), _list(planA, n)), n);
    }

    function _queue(uint32 n, bytes32 lockHash) internal {
        vm.prank(founderA);
        sales.queueLock(planA, n, lockHash);
    }

    function _count(Vm.Log[] memory logs, bytes32 topic0) internal view returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(sales) && logs[i].topics[0] == topic0) ++n;
        }
    }

    // ================================================== publish stores the lock =======================================

    function test_publishItemStoresBothHashesAndEmitsTheLockEvent() public {
        bytes32 lockHash = keccak256("the lock file");
        bytes32 listHash = keccak256("the list file");
        vm.expectEmit(true, true, false, true, address(sales));
        emit AccessSales.ItemPublished(planA, 0, PRICE, 0, uint64(block.timestamp));
        vm.expectEmit(true, true, false, true, address(sales));
        emit AccessSales.ItemLockSet(planA, 0, lockHash, listHash);
        vm.prank(founderA);
        assertEq(sales.publishItem(planA, 0, PRICE, 0, lockHash, listHash), 0);
        (bytes32 l, bytes32 h) = _stored(planA, 0);
        assertEq(l, lockHash, "the lock hash is the first word");
        assertEq(h, listHash, "the list hash is the second word");
        assertEq(sales.itemCount(planA), 1);
        // The two words are not mixed up: a second item with the two swapped keeps them apart.
        vm.prank(founderA);
        sales.publishItem(planA, 1, PRICE, 0, listHash, lockHash);
        (l, h) = _stored(planA, 1);
        assertEq(l, listHash);
        assertEq(h, lockHash);
        // Another plan's item with the same number holds nothing.
        (l, h) = _stored(planB, 0);
        assertEq(l, ZERO);
        assertEq(h, ZERO);
    }

    function test_aZeroLockHashAndAZeroListHashAreEachRefused() public {
        vm.startPrank(founderA);
        vm.expectRevert(AccessSales.NoLock.selector);
        sales.publishItem(planA, 0, PRICE, 0, ZERO, _list(planA, 0));
        vm.expectRevert(AccessSales.NoLock.selector);
        sales.publishItem(planA, 0, PRICE, 0, _lock(planA, 0), ZERO);
        vm.expectRevert(AccessSales.NoLock.selector);
        sales.publishItem(planA, 0, PRICE, 0, ZERO, ZERO);
        vm.stopPrank();
        assertEq(sales.itemCount(planA), 0, "nothing was put up");
        // The same call with both hashes lands: the refusals above were about the hashes and nothing else.
        _put(0);
        assertEq(sales.itemCount(planA), 1);
    }

    function test_publishItemsStoresEachItemsOwnPairAndRefusesAZeroInTheMiddle() public {
        AccessSales.ItemIn[] memory ins = new AccessSales.ItemIn[](3);
        for (uint32 i; i < 3; ++i) {
            ins[i] = AccessSales.ItemIn({
                price: PRICE, flags: 0, lockHash: _lock(planA, 10 + i), listHash: _list(planA, 20 + i)
            });
        }
        vm.recordLogs();
        vm.prank(founderA);
        assertEq(sales.publishItems(planA, 0, ins), 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(_count(logs, AccessSales.ItemLockSet.selector), 3, "one lock event per item");
        for (uint32 i; i < 3; ++i) {
            (bytes32 l, bytes32 h) = _stored(planA, i);
            assertEq(l, _lock(planA, 10 + i), "each item has its own lock");
            assertEq(h, _list(planA, 20 + i), "and its own list");
        }
        // A zero lock hash in the middle of a batch, then a zero list hash in the middle.
        ins[1].lockHash = ZERO;
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NoLock.selector);
        sales.publishItems(planA, 3, ins);
        ins[1].lockHash = _lock(planA, 31);
        ins[1].listHash = ZERO;
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NoLock.selector);
        sales.publishItems(planA, 3, ins);
        assertEq(sales.itemCount(planA), 3, "the batch did not land");
    }

    function test_aNonSellerCannotPublish() public {
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.publishItem(planA, 0, PRICE, 0, _lock(planA, 0), _list(planA, 0));
    }

    // ================================================== the order of the checks =======================================

    function test_theChecksRunInTheFixedOrder() public {
        // A stranger with a wrong number, a bad price and zero hashes: the seller check is first.
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.publishItem(planA, 5, 1, 0, ZERO, ZERO);
        // The seller with a wrong number, a bad price and zero hashes: the number is next.
        vm.prank(founderA);
        vm.expectRevert(AccessSales.WrongNumber.selector);
        sales.publishItem(planA, 5, 1, 0, ZERO, ZERO);
        // The right number, a bad price and zero hashes: the price is checked before the hashes.
        vm.prank(founderA);
        vm.expectRevert(AccessSales.PriceTooLow.selector);
        sales.publishItem(planA, 0, 1, 0, ZERO, ZERO);
        // The right number, a good price and zero hashes: only now the lock.
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NoLock.selector);
        sales.publishItem(planA, 0, PRICE, 0, ZERO, ZERO);
    }

    function test_aSignersOpenItemNeedsNoticeBeforeTheLockIsLookedAt() public {
        _put(0);
        _makePair(planA, treasuryA, founderA, bob);
        // A Pair signer publishing an open item (for sale) with zero hashes: the notice rule answers first.
        vm.prank(bob);
        vm.expectRevert(AccessSales.NeedsNotice.selector);
        sales.publishItem(planA, 1, PRICE, 0, ZERO, ZERO);
        // The same signer with a closed item and zero hashes reaches the lock check.
        vm.prank(bob);
        vm.expectRevert(AccessSales.NoLock.selector);
        sales.publishItem(planA, 1, 0, 4, ZERO, ZERO);
        // And with both hashes a closed item lands.
        vm.prank(bob);
        assertEq(sales.publishItem(planA, 1, 0, 4, _lock(planA, 1), _list(planA, 1)), 1);
    }

    // ================================================== queueLock =====================================================

    function test_onlyTheRunnerQueuesAndAStrangerAndASignerAreRefused() public {
        _put(0);
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.queueLock(planA, 0, keccak256("new"));
        _makePair(planA, treasuryA, founderA, bob);
        // A Pair signer is a seller for other things, but not for this one: the runner is now the Pair itself.
        vm.prank(bob);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.queueLock(planA, 0, keccak256("new"));
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.queueLock(planA, 0, keccak256("new"));
        (, uint64 due,) = _queuedOf(planA, 0);
        assertEq(due, 0, "nothing was queued");
    }

    function test_aSingleRunnerQueuesAndItIsShownInTheViews() public {
        _put(0);
        _queue(0, keccak256("new"));
        (bytes32 l, uint64 due, uint64 seat) = _queuedOf(planA, 0);
        assertEq(l, keccak256("new"));
        assertEq(due, block.timestamp + NOTICE);
        assertEq(seat, treasuryA.agentEpoch());
    }

    function test_queueLockNeedsAPublishedItemAndANonZeroHash() public {
        _put(0);
        // The number is not published, and the hash is zero too: the item check is first.
        vm.prank(founderA);
        vm.expectRevert(AccessSales.UnknownItem.selector);
        sales.queueLock(planA, 1, ZERO);
        vm.prank(founderA);
        vm.expectRevert(AccessSales.UnknownItem.selector);
        sales.queueLock(planA, 1, keccak256("x"));
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NoLock.selector);
        sales.queueLock(planA, 0, ZERO);
    }

    function test_aQueuedLockWaitsItsNoticeThenReplacesOnlyTheLockHash() public {
        _put(0);
        bytes32 next = keccak256("a re-sealed lock");
        vm.expectEmit(true, true, false, true, address(sales));
        emit AccessSales.LockQueued(planA, 0, next, uint64(block.timestamp) + NOTICE);
        _queue(0, next);
        (bytes32 l, uint64 due, uint64 seat) = _queuedOf(planA, 0);
        assertEq(l, next);
        assertEq(due, block.timestamp + NOTICE);
        assertEq(seat, treasuryA.agentEpoch());
        // Before the notice ends, and one second before it: not yet; the old lock stands.
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyLock(planA, 0);
        vm.warp(block.timestamp + NOTICE - 1);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyLock(planA, 0);
        (bytes32 stored,) = _stored(planA, 0);
        assertEq(stored, _lock(planA, 0), "the old lock is still the lock");
        // At the notice, anyone may apply it.
        vm.warp(block.timestamp + 1);
        vm.expectEmit(true, true, false, true, address(sales));
        emit AccessSales.ItemLockSet(planA, 0, next, _list(planA, 0));
        vm.prank(alice);
        sales.applyLock(planA, 0);
        (bytes32 newLock, bytes32 list) = _stored(planA, 0);
        assertEq(newLock, next, "the lock is the queued one");
        assertEq(list, _list(planA, 0), "the list hash is never touched");
        (l, due, seat) = _queuedOf(planA, 0);
        assertEq(l, ZERO);
        assertEq(due, 0, "the queue is gone");
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyLock(planA, 0);
    }

    function test_applyWithNothingQueuedIsRefused() public {
        _put(0);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyLock(planA, 0);
        // An item that does not exist has no queue either.
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyLock(planA, 9);
    }

    function test_aSecondQueueReplacesTheFirstAndRestartsTheNotice() public {
        _put(0);
        bytes32 first = keccak256("first");
        bytes32 second = keccak256("second");
        _queue(0, first);
        (, uint64 due1,) = _queuedOf(planA, 0);
        vm.warp(block.timestamp + 5 days);
        _queue(0, second);
        (bytes32 l, uint64 due2,) = _queuedOf(planA, 0);
        assertEq(l, second, "the second replaced the first");
        assertEq(due2, due1 + 5 days, "and the notice restarted");
        // At the first notice's end the second is still waiting.
        vm.warp(due1);
        vm.expectRevert(AccessSales.NotYet.selector);
        sales.applyLock(planA, 0);
        vm.warp(due2);
        sales.applyLock(planA, 0);
        (bytes32 stored,) = _stored(planA, 0);
        assertEq(stored, second, "the first value never applies");
    }

    function test_aQueueFromARunnerSeatThatMovedOnIsDead() public {
        _put(0);
        _queue(0, keccak256("old runner's lock"));
        // The runner hands the seat to carol.
        vm.prank(founderA);
        treasuryA.handOver(carol, false);
        vm.prank(carol);
        treasuryA.takeSeat();
        assertEq(treasuryA.runner(), carol);
        vm.warp(block.timestamp + NOTICE);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyLock(planA, 0);
        (bytes32 stored,) = _stored(planA, 0);
        assertEq(stored, _lock(planA, 0), "the old runner's queue never applies");
        // The new runner can see that something is still recorded, and clears it.
        vm.prank(carol);
        sales.cancelLock(planA, 0);
        (, uint64 due,) = _queuedOf(planA, 0);
        assertEq(due, 0);
    }

    /// @dev The seat a queued lock is stamped with is the seat of the runner who queued it, not zero: a queue made after the seat
    /// has changed hands applies, and one made in a seat that has since moved on again is dead. Every other lock test queues
    /// while the seat is still the first one, where the seat number is 0, so a queue that always stored 0 would pass them all.
    function test_aLockQueuedInALaterSeatCarriesThatSeatAndAppliesThereAndDiesWhenItMovesOn() public {
        _put(0);
        // The seat changes hands once: carol is runner in seat 1.
        vm.prank(founderA);
        treasuryA.handOver(carol, false);
        vm.prank(carol);
        treasuryA.takeSeat();
        uint256 epoch1 = treasuryA.agentEpoch();
        assertGt(epoch1, 0, "the seat moved on");
        bytes32 next = keccak256("carol's lock");
        vm.prank(carol);
        sales.queueLock(planA, 0, next);
        (,, uint64 seat) = _queuedOf(planA, 0);
        assertEq(seat, epoch1, "the queue is stamped with the seat it was made in, not zero");
        vm.warp(block.timestamp + NOTICE);
        sales.applyLock(planA, 0);
        (bytes32 stored,) = _stored(planA, 0);
        assertEq(stored, next, "a queue of the new runner applies in the new seat");

        // Queue again in seat 1, then the seat moves on to seat 2: that queue is dead.
        bytes32 later = keccak256("carol's second lock");
        vm.prank(carol);
        sales.queueLock(planA, 0, later);
        vm.prank(carol);
        treasuryA.handOver(founderA, false);
        vm.prank(founderA);
        treasuryA.takeSeat();
        assertGt(treasuryA.agentEpoch(), epoch1, "the seat moved on again");
        vm.warp(block.timestamp + NOTICE);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyLock(planA, 0);
        (stored,) = _stored(planA, 0);
        assertEq(stored, next, "the dead queue did not apply");
    }

    // ================================================== cancelLock ====================================================

    function test_theRunnerCancelsAndThenNothingApplies() public {
        _put(0);
        _queue(0, keccak256("n"));
        vm.expectEmit(true, true, false, true, address(sales));
        emit AccessSales.LockCancelled(planA, 0, founderA);
        vm.prank(founderA);
        sales.cancelLock(planA, 0);
        (bytes32 l, uint64 due,) = _queuedOf(planA, 0);
        assertEq(l, ZERO);
        assertEq(due, 0);
        vm.warp(block.timestamp + NOTICE);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.applyLock(planA, 0);
    }

    function test_eitherPairSignerCancelsAndAStrangerCannot() public {
        _put(0);
        _queue(0, keccak256("n"));
        _makePair(planA, treasuryA, founderA, bob);
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.cancelLock(planA, 0);
        vm.expectEmit(true, true, false, true, address(sales));
        emit AccessSales.LockCancelled(planA, 0, bob);
        vm.prank(bob);
        sales.cancelLock(planA, 0);
        (, uint64 due,) = _queuedOf(planA, 0);
        assertEq(due, 0, "the second signer cancelled it");
    }

    function test_theFirstPairSignerCancelsToo() public {
        _put(0);
        _queue(0, keccak256("m"));
        _makePair(planA, treasuryA, founderA, bob);
        vm.expectEmit(true, true, false, true, address(sales));
        emit AccessSales.LockCancelled(planA, 0, founderA);
        vm.prank(founderA);
        sales.cancelLock(planA, 0);
        (, uint64 due,) = _queuedOf(planA, 0);
        assertEq(due, 0, "and so did the first");
    }

    function test_cancellingWithNothingQueuedIsRefusedForASeller() public {
        _put(0);
        // A stranger with nothing queued: the seller check comes first.
        vm.prank(alice);
        vm.expectRevert(AccessSales.NotSeller.selector);
        sales.cancelLock(planA, 0);
        vm.prank(founderA);
        vm.expectRevert(AccessSales.NothingQueued.selector);
        sales.cancelLock(planA, 0);
    }

    // ================================================== pause =========================================================

    function test_queueingAndApplyingWorkWhilePaused() public {
        _put(0);
        vm.prank(salesOwner);
        sales.pause();
        assertTrue(sales.paused());
        bytes32 next = keccak256("paused");
        _queue(0, next);
        vm.warp(block.timestamp + NOTICE);
        sales.applyLock(planA, 0);
        (bytes32 stored,) = _stored(planA, 0);
        assertEq(stored, next, "a pause stops neither the queue nor its applying");
        // Publishing is another matter: it stops.
        vm.prank(founderA);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.publishItem(planA, 1, PRICE, 0, _lock(planA, 1), _list(planA, 1));
    }

    function test_cancellingWorksWhilePaused() public {
        _put(0);
        _queue(0, keccak256("x"));
        vm.prank(salesOwner);
        sales.pause();
        vm.prank(founderA);
        sales.cancelLock(planA, 0);
        (, uint64 due,) = _queuedOf(planA, 0);
        assertEq(due, 0);
    }

    // ================================================== the interface =================================================

    function test_aLockChangeDoesNotTouchWhatSomeoneAlreadyOwns() public {
        _put(0);
        vm.deal(alice, 1 ether);
        usd.mint(alice, 10e6);
        vm.startPrank(alice);
        usd.approve(address(sales), type(uint256).max);
        sales.buyItem(planA, 0, alice, type(uint256).max, 10_000);
        vm.stopPrank();
        assertTrue(sales.owns(planA, alice, 0));
        _queue(0, keccak256("later"));
        vm.warp(block.timestamp + NOTICE);
        sales.applyLock(planA, 0);
        assertTrue(sales.owns(planA, alice, 0), "access is never taken by a new lock");
    }
}
