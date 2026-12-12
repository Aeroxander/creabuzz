// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "oz5/access/Ownable.sol";
import {OperatorSet} from "../src/OperatorSet.sol";

/// @notice The launch list of renewal operators (docs/next-version/OPERATOR-RENEWALS.md, section 3): a change waits 14 days
/// and only the owner starts, cancels and applies it; at most 32 members; `pick` and `isOperator` stay consistent through
/// every add and removal.
contract OperatorSetTest is Test {
    OperatorSet internal set;
    address internal owner = makeAddr("owner");
    address internal stranger = makeAddr("stranger");
    uint64 internal constant DELAY = 14 days;

    function setUp() public {
        vm.warp(1_700_000_000);
        set = new OperatorSet(owner);
    }

    function _add(address who) internal {
        vm.prank(owner);
        set.queue(who, true);
        vm.warp(vm.getBlockTimestamp() + DELAY);
        vm.prank(owner);
        set.applyChange(who);
    }

    function _who(uint256 i) internal pure returns (address) {
        return address(uint160(0x1000 + i));
    }

    // ---- the notice and the owner

    function test_aChangeWaitsFourteenDaysToTheSecond() public {
        address a = _who(1);
        uint256 start = vm.getBlockTimestamp();
        vm.expectEmit(true, false, false, true);
        emit OperatorSet.ChangeQueued(a, true, uint64(start + DELAY));
        vm.prank(owner);
        set.queue(a, true);
        vm.warp(start + DELAY - 1);
        vm.prank(owner);
        vm.expectRevert(OperatorSet.NotYet.selector);
        set.applyChange(a);
        assertFalse(set.isOperator(a), "not a member before the notice runs out");
        vm.warp(start + DELAY);
        vm.expectEmit(true, false, false, false);
        emit OperatorSet.OperatorAdded(a);
        vm.prank(owner);
        set.applyChange(a);
        assertTrue(set.isOperator(a));
        (bool add, uint64 due) = set.changeOf(a);
        assertEq(uint256(due), 0, "nothing waits after the apply");
        assertFalse(add);
    }

    function test_onlyTheOwnerQueuesCancelsAndAppliesEvenWhenDue() public {
        address a = _who(1);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        set.queue(a, true);
        vm.prank(owner);
        set.queue(a, true);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        set.cancel(a);
        vm.warp(vm.getBlockTimestamp() + DELAY); // due: still the owner only
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        set.applyChange(a);
        assertFalse(set.isOperator(a));
        // the stranger check comes before the nothing-pending check
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        set.applyChange(_who(9));
    }

    function test_cancelDropsAWaitingChangeAndNothingWaitingIsRefused() public {
        address a = _who(1);
        vm.prank(owner);
        vm.expectRevert(OperatorSet.NothingPending.selector);
        set.cancel(a);
        vm.prank(owner);
        vm.expectRevert(OperatorSet.NothingPending.selector);
        set.applyChange(a);
        vm.prank(owner);
        set.queue(a, true);
        vm.expectEmit(true, false, false, false);
        emit OperatorSet.ChangeCancelled(a);
        vm.prank(owner);
        set.cancel(a);
        vm.warp(vm.getBlockTimestamp() + DELAY);
        vm.prank(owner);
        vm.expectRevert(OperatorSet.NothingPending.selector);
        set.applyChange(a);
    }

    function test_aNewerChangeForTheSameAddressReplacesAndRestartsTheNotice() public {
        address a = _who(1);
        _add(a);
        uint256 start = vm.getBlockTimestamp();
        vm.prank(owner);
        set.queue(a, false);
        vm.warp(start + 10 days);
        vm.prank(owner);
        set.queue(a, false);
        vm.warp(start + DELAY);
        vm.prank(owner);
        vm.expectRevert(OperatorSet.NotYet.selector);
        set.applyChange(a);
        vm.warp(start + 10 days + DELAY);
        vm.prank(owner);
        set.applyChange(a);
        assertFalse(set.isOperator(a));
    }

    // ---- membership rules

    function test_theZeroAddressDuplicatesAndStrangersAreRefused() public {
        address a = _who(1);
        vm.startPrank(owner);
        vm.expectRevert(OperatorSet.BadAddress.selector);
        set.queue(address(0), true);
        vm.expectRevert(OperatorSet.NotMember.selector);
        set.queue(a, false);
        vm.stopPrank();
        _add(a);
        vm.prank(owner);
        vm.expectRevert(OperatorSet.AlreadyMember.selector);
        set.queue(a, true);
    }

    function test_theThirtyThirdMemberIsRefusedAtApply() public {
        for (uint256 i; i < 32; ++i) {
            vm.prank(owner);
            set.queue(_who(i), true);
        }
        vm.prank(owner);
        set.queue(_who(32), true); // the 33rd waits like the rest: the cap is checked where the list changes
        vm.warp(vm.getBlockTimestamp() + DELAY);
        for (uint256 i; i < 32; ++i) {
            vm.prank(owner);
            set.applyChange(_who(i));
        }
        assertEq(set.members().length, 32);
        vm.prank(owner);
        vm.expectRevert(OperatorSet.TooMany.selector);
        set.applyChange(_who(32));
        assertFalse(set.isOperator(_who(32)));
        assertEq(set.members().length, 32);
    }

    // ---- pick and isOperator

    function test_anEmptyListPicksZeroAndHasNoMembers() public view {
        assertEq(set.pick(0), address(0));
        assertEq(set.pick(type(uint256).max), address(0));
        assertEq(set.members().length, 0);
        assertFalse(set.isOperator(address(0)));
    }

    function test_pickIsTheSeatBySeedModuloTheLength() public {
        for (uint256 i; i < 5; ++i) {
            _add(_who(i));
        }
        for (uint256 seed; seed < 12; ++seed) {
            assertEq(set.pick(seed), _who(seed % 5));
        }
        assertEq(set.pick(type(uint256).max), _who(type(uint256).max % 5));
    }

    function test_overAnyLengthConsecutiveSeedsEveryMemberIsPickedOnce() public {
        for (uint256 i; i < 7; ++i) {
            _add(_who(i));
        }
        for (uint256 start = 1e30; start < 1e30 + 5; ++start) {
            uint256 seen;
            for (uint256 k; k < 7; ++k) {
                address got = set.pick(start + k);
                for (uint256 i; i < 7; ++i) {
                    if (got == _who(i)) seen |= 1 << i;
                }
            }
            assertEq(seen, 127, "each member exactly once");
        }
    }

    function test_removingAMiddleMemberKeepsPickAndIsOperatorConsistent() public {
        for (uint256 i; i < 5; ++i) {
            _add(_who(i));
        }
        vm.prank(owner);
        set.queue(_who(1), false);
        vm.warp(vm.getBlockTimestamp() + DELAY);
        vm.expectEmit(true, false, false, false);
        emit OperatorSet.OperatorRemoved(_who(1));
        vm.prank(owner);
        set.applyChange(_who(1));
        assertFalse(set.isOperator(_who(1)));
        address[] memory list = set.members();
        assertEq(list.length, 4);
        for (uint256 i; i < list.length; ++i) {
            assertTrue(set.isOperator(list[i]), "every listed member is a member");
            assertTrue(list[i] != _who(1), "the removed one is gone");
            assertEq(set.pick(i), list[i], "pick walks the list");
        }
        // the last one moved into the hole and can still be removed
        vm.prank(owner);
        set.queue(_who(4), false);
        vm.warp(vm.getBlockTimestamp() + DELAY);
        vm.prank(owner);
        set.applyChange(_who(4));
        assertEq(set.members().length, 3);
        assertFalse(set.isOperator(_who(4)));
        assertTrue(set.isOperator(_who(0)) && set.isOperator(_who(2)) && set.isOperator(_who(3)));
        // removing everyone leaves an empty list that picks zero
        address[3] memory rest = [_who(0), _who(2), _who(3)];
        for (uint256 i; i < rest.length; ++i) {
            vm.prank(owner);
            set.queue(rest[i], false);
        }
        vm.warp(vm.getBlockTimestamp() + DELAY);
        for (uint256 i; i < rest.length; ++i) {
            vm.prank(owner);
            set.applyChange(rest[i]);
        }
        assertEq(set.members().length, 0);
        assertEq(set.pick(7), address(0));
    }

    function test_theOwnerCanHandTheKeyOverInTwoSteps() public {
        address next = makeAddr("next");
        vm.prank(owner);
        set.transferOwnership(next);
        assertEq(set.owner(), owner, "not yet");
        vm.prank(next);
        set.acceptOwnership();
        assertEq(set.owner(), next);
    }
}
