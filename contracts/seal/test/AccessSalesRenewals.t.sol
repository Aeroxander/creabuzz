// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {IOperatorSet} from "../src/IOperatorSet.sol";
import {OperatorSet} from "../src/OperatorSet.sol";
import {AccessSalesOperatorsBase} from "./AccessSalesOperatorsBase.sol";
import {HostileSet, WeightedSet} from "./AccessSalesOperatorMocks.sol";

/// @notice The renewal path with operators (docs/next-version/OPERATOR-RENEWALS.md, sections 4, 5 and 9): the first day of the
/// window that belongs to the operator whose turn it is, the takeover, the round robin, a list that fails in every way, the
/// batch, the codes, the outage and the claim. Every refusal is checked to have written nothing.
contract AccessSalesRenewalsTest is AccessSalesOperatorsBase {
    // ================================================== the slot ======================================================

    /// @dev A subscriber, the clock at the first second of its window's exclusive day, the operator whose turn it is and
    /// another operator.
    function _slotWorld(string memory name)
        internal
        returns (address who, uint64 paid, address assigned, address other)
    {
        (who, paid) = _subscriber(name);
        vm.warp(paid - 3 days);
        assigned = _assigned(who);
        assertTrue(assigned != address(0), "an operator has the turn");
        other = _otherThan(assigned);
    }

    function test_inTheSlotOnlyTheAssignedOperatorAndTheSubscriberMayRenew() public {
        (address who,, address a, address b) = _slotWorld("s1");
        // renewable, asked as each caller
        _expectRenewable(a, who, true, 0);
        _expectRenewable(who, who, true, 0);
        _expectRenewable(b, who, false, 11);
        _expectRenewable(stranger, who, false, 11);
        _expectRenewable(keeper, who, false, 11);
        _expectRenewable(founderA, who, false, 11);

        bytes32 before = _snap(who, b);
        address[3] memory refused = [b, stranger, keeper];
        for (uint256 i; i < refused.length; ++i) {
            vm.startStateDiffRecording();
            vm.prank(refused[i]);
            vm.expectRevert(AccessSales.SlotReserved.selector);
            sales.renew(planA, who);
            _assertNoWrites(vm.stopAndReturnStateDiff(), "renew refused");
            vm.startStateDiffRecording();
            assertEq(_renewManyBy(refused[i], who), 11, "the batch says reserved");
            _assertNoWrites(vm.stopAndReturnStateDiff(), "renewMany refused");
        }
        assertEq(_snap(who, b), before, "nothing moved");
        assertEq(sales.renewalsOf(planA, who), 0, "the turn is still the assigned operator's");
        assertEq(_assigned(who), a, "and so is the assignment");
    }

    function test_theAssignedOperatorEarnsInTheSlotAsRoleOne() public {
        (address who, uint64 paid, address a,) = _slotWorld("s2");
        uint256 pl0 = _platform();
        uint256 owed0 = sales.owedOf(planA);
        vm.expectEmit(true, true, true, true);
        emit AccessSales.Earned(a, planA, who, OP_PART, ROLE_SLOT);
        _renewBy(a, who);
        assertEq(sales.earnedOf(a), OP_PART);
        assertEq(_platform() - pl0, PLATFORM_FULL - OP_PART, "the platform kept 3%");
        assertEq(sales.owedOf(planA) - owed0, PRICE * 95 / 100, "the creator got 95%");
        assertEq(_paidUntil(who), paid + 30 days);
        assertEq(sales.renewalsOf(planA, who), 1);
        assertEq(_earnedByAll(), OP_PART, "nobody else earned");
    }

    function test_theSubscriberMayRenewInTheSlotAndNobodyEarns() public {
        (address who, uint64 paid,,) = _slotWorld("s3");
        uint256 pl0 = _platform();
        _renewBy(who, who);
        assertEq(_earnedByAll(), 0);
        assertEq(_platform() - pl0, PLATFORM_FULL, "the platform kept its whole part");
        assertEq(_paidUntil(who), paid + 30 days);
        assertEq(sales.renewalsOf(planA, who), 1, "the turn was spent");
    }

    function test_aStrangerInTheSlotCannotSpendTheOperatorsTurn() public {
        (address who,, address a, address b) = _slotWorld("s4");
        vm.prank(stranger);
        vm.expectRevert(AccessSales.SlotReserved.selector);
        sales.renew(planA, who);
        // the turn survived: the assigned operator still earns, role 1
        _renewBy(a, who);
        assertEq(sales.earnedOf(a), OP_PART);
        assertEq(sales.earnedOf(b), 0);
    }

    function test_theSlotIsOpenWhenTheCarveIsZeroOrThereIsNoList() public {
        vm.prank(salesOwner);
        sales.proposeCarve(0, 0);
        _warpBy(14 days);
        vm.prank(salesOwner);
        sales.applyCarve();
        (address who, uint64 paid) = _subscriber("s5");
        vm.warp(paid - 3 days);
        _expectRenewable(stranger, who, true, 0);
        _renewBy(stranger, who);
        assertEq(_earnedByAll(), 0);
    }

    // ---- the edges, to the second (the shared table of access-operators.json)

    function test_theSlotEdgesHoldToTheSecondForEveryCaller() public {
        string memory json = vm.readFile("../../packages/creaton-core/test-fixtures/access-operators.json");
        (address who, uint64 paid) = _subscriber("edge");
        address a = _assigned(who);
        uint256 rows;
        for (;; ++rows) {
            string memory at = string.concat(".slotEdges.rows[", vm.toString(rows), "]");
            if (!vm.keyExistsJson(json, at)) break;
            _checkEdgeRow(json, at, who, paid, a, _otherThan(a));
        }
        assertEq(rows, 6);
    }

    /// @dev One row of the table: for each of the four callers, the code of a batch of one at that second, the view's
    /// answer where the call was refused, and who earned where it went through. The world is put back after each caller.
    function _checkEdgeRow(string memory json, string memory at, address who, uint64 paid, address a, address b)
        internal
    {
        int256 offset = vm.parseJsonInt(json, string.concat(at, ".offset"));
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 when = uint256(int256(uint256(paid)) + offset);
        address[4] memory callers = [a, b, stranger, who];
        string[4] memory keys = [".A", ".B", ".N", ".S"];
        for (uint256 c; c < 4; ++c) {
            uint256 snap = vm.snapshotState();
            vm.warp(when);
            // forge-lint: disable-next-line(unsafe-typecast)
            uint8 expect = uint8(vm.parseJsonUint(json, string.concat(at, keys[c])));
            vm.recordLogs();
            assertEq(_renewManyBy(callers[c], who), expect, string.concat("code at offset ", vm.toString(offset)));
            Vm.Log[] memory logs = vm.getRecordedLogs();
            if (expect != 0) {
                (bool ok, uint8 reason) = _renewableAs(callers[c], who);
                assertFalse(ok);
                assertEq(reason, expect, "the view says the same");
            } else {
                assertEq(sales.renewalsOf(planA, who), 1, "it renewed");
                uint8 role = _roleInTable(json, at, callers[c], a, b);
                assertEq(sales.earnedOf(callers[c]), role == 0 ? 0 : OP_PART, "who earned");
                assertEq(_roleEarnedBy(logs, callers[c]), role, "and with which role (1 slot, 2 takeover)");
            }
            vm.revertToState(snap);
        }
    }

    /// @dev The role the table gives `who` on this row: `A:1` and `A:2,B:2` name the earners and their role digit (1 slot, 2
    /// takeover); 0 when `who` is not named (a stranger, the subscriber, or a row where nobody earns).
    function _roleInTable(string memory json, string memory at, address who, address a, address b)
        internal
        view
        returns (uint8)
    {
        bytes memory earns = bytes(vm.parseJsonString(json, string.concat(at, ".earns")));
        bytes1 letter = who == a ? bytes1("A") : who == b ? bytes1("B") : bytes1(0);
        if (letter == 0) return 0;
        for (uint256 i; i + 2 < earns.length; ++i) {
            // forge-lint: disable-next-line(unsafe-typecast)
            if (earns[i] == letter && earns[i + 1] == ":") return uint8(earns[i + 2]) - 48;
        }
        return 0;
    }

    /// @dev The role of the `Earned` event the sales contract emitted for `who` in `logs` (0: none). One renewal pays a person
    /// at most once, so the first one is the one.
    function _roleEarnedBy(Vm.Log[] memory logs, address who) internal view returns (uint8) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(sales) || logs[i].topics[0] != AccessSales.Earned.selector) continue;
            if (address(uint160(uint256(logs[i].topics[1]))) != who) continue;
            (, uint8 role) = abi.decode(logs[i].data, (uint256, uint8));
            return role;
        }
        return 0;
    }

    // ================================================== the takeover ==================================================

    function test_afterTheSlotAnyOperatorEarnsAsRoleTwoAndNobodyElseDoes() public {
        (address who, uint64 paid) = _subscriber("t1");
        vm.warp(paid - 2 days);
        assertEq(_assigned(who), address(0), "nobody holds an exclusive right any more");
        uint256 snap = vm.snapshotState();
        address[4] memory ops = [opA, opB, opC, opD];
        for (uint256 i; i < ops.length; ++i) {
            vm.expectEmit(true, true, true, true);
            emit AccessSales.Earned(ops[i], planA, who, OP_PART, ROLE_TAKEOVER);
            _renewBy(ops[i], who);
            assertEq(sales.earnedOf(ops[i]), OP_PART, "any operator earns in the takeover");
            vm.revertToState(snap);
            snap = vm.snapshotState();
        }
        address[4] memory nobody = [stranger, keeper, founderA, who];
        for (uint256 i; i < nobody.length; ++i) {
            uint256 pl0 = _platform();
            _renewBy(nobody[i], who);
            assertEq(_earnedByAll(), 0, "a non-operator never earns");
            assertEq(_platform() - pl0, PLATFORM_FULL, "the platform kept its whole part");
            vm.revertToState(snap);
            snap = vm.snapshotState();
        }
    }

    function test_aRemovedOperatorEarnsNothingButKeepsWhatItEarned() public {
        (address c1, uint64 p1) = _subscriber("t2a");
        _warpBy(10 days);
        (address c2, uint64 p2) = _subscriber("t2b");
        vm.warp(p1 - 2 days);
        _renewBy(opC, c1);
        assertEq(sales.earnedOf(opC), OP_PART);
        // the owner of the list removes opC: 14 days' notice, then it is gone
        vm.prank(setOwner);
        set.queue(opC, false);
        _warpBy(14 days);
        vm.prank(setOwner);
        set.applyChange(opC);
        assertFalse(set.isOperator(opC));
        assertLe(block.timestamp, p2 + 7 days, "the second subscription is still renewable");
        _renewBy(opC, c2);
        assertEq(sales.earnedOf(opC), OP_PART, "it earned nothing more");
        // and what it earned is still its own
        uint256 bal0 = usd.balanceOf(opC);
        sales.claimEarned(opC);
        assertEq(usd.balanceOf(opC) - bal0, OP_PART);
    }

    // ================================================== the round robin ================================================

    function test_theTurnWalksTheListInOrderOneTurnPerRenewal() public {
        (address who, uint64 paid) = _subscriber("rr");
        address[] memory ops = _four();
        uint256 seen;
        for (uint256 r; r < 8; ++r) {
            vm.warp(paid - 3 days);
            address expected = ops[_expectedIndex(planA, who, r, 4)];
            assertEq(_assigned(who), expected, "the turn is the rule's");
            assertEq(sales.renewalsOf(planA, who), r);
            _renewBy(expected, who);
            paid = _paidUntil(who);
            if (r < 4) seen |= 1 << _expectedIndex(planA, who, r, 4);
        }
        assertEq(seen, 15, "over four consecutive turns every operator goes once");
    }

    function test_theSharedAssignmentVectorsMatchTheRule() public view {
        string memory json = vm.readFile("../../packages/creaton-core/test-fixtures/access-operators.json");
        bytes32 plan = vm.parseJsonBytes32(json, ".assignment.plan");
        uint256 rows;
        for (;; ++rows) {
            string memory at = string.concat(".assignment.rows[", vm.toString(rows), "]");
            if (!vm.keyExistsJson(json, at)) break;
            address who = vm.parseJsonAddress(json, string.concat(at, ".subscriber"));
            uint256 n = vm.parseJsonUint(json, string.concat(at, ".n"));
            uint256[] memory idx = vm.parseJsonUintArray(json, string.concat(at, ".indexes"));
            assertEq(idx.length, 7);
            for (uint256 r; r < idx.length; ++r) {
                assertEq(_expectedIndex(plan, who, r, n), idx[r], "the table's index");
            }
        }
        assertEq(rows, 4);
        assertEq(
            keccak256(abi.encode(plan, vm.parseJsonAddress(json, ".assignment.subscribers[0].subscriber"))),
            vm.parseJsonBytes32(json, ".assignment.subscribers[0].hash")
        );
    }

    function test_whenTheLateRenewerRenewsDoesNotChangeTheNextAssignment() public {
        (address who, uint64 paid) = _subscriber("grind");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        uint256 snap = vm.snapshotState();
        // the same renewal at three different seconds: in the slot by the assigned operator, in the takeover and on the last
        // late second by a non-operator
        uint256[3] memory when = [uint256(paid) - 3 days, uint256(paid) - 2 days, uint256(paid) + 7 days];
        address[3] memory by = [a, keeper, keeper];
        address expected = _four()[_expectedIndex(planA, who, 1, 4)];
        for (uint256 i; i < when.length; ++i) {
            vm.warp(when[i]);
            _renewBy(by[i], who);
            assertEq(_assigned(who), expected, "the next assignment does not depend on when the renewal happened");
            vm.revertToState(snap);
            snap = vm.snapshotState();
        }
    }

    function test_twoSubscribersAreNotAlwaysGivenTheSameOperator() public {
        address[8] memory subs;
        uint256 distinct;
        address first;
        for (uint256 i; i < subs.length; ++i) {
            (subs[i],) = _subscriber(string.concat("two", vm.toString(i)));
            address a = _assigned(subs[i]);
            assertEq(a, _four()[_expectedIndex(planA, subs[i], 0, 4)]);
            if (i == 0) first = a;
            if (a != first) distinct++;
        }
        assertGt(distinct, 0, "the hash spreads subscribers over the list");
    }

    function test_aWeightedListIsFollowedWithTheSalesContractUnchanged() public {
        address[] memory who = new address[](2);
        uint8[] memory weight = new uint8[](2);
        (who[0], who[1]) = (opA, opB);
        (weight[0], weight[1]) = (2, 1);
        WeightedSet weighted = new WeightedSet(who, weight);
        vm.prank(salesOwner);
        sales.proposeOperators(address(weighted));
        _warpBy(14 days);
        vm.prank(salesOwner);
        sales.applyOperators();
        (address s, uint64 paid) = _subscriber("w");
        uint256 aTurns;
        for (uint256 r; r < 9; ++r) {
            vm.warp(paid - 3 days);
            address a = _assigned(s);
            if (a == opA) ++aTurns;
            _renewBy(a, s);
            paid = _paidUntil(s);
        }
        assertEq(aTurns, 6, "opA has two of every three turns");
    }

    // ================================================== the counter ===================================================

    function test_theCounterMovesOnlyOnARenewal() public {
        (address who, uint64 paid) = _subscriber("c1");
        assertEq(sales.renewalsOf(planA, who), 0, "subscribing is not a turn");
        vm.prank(carol);
        sales.giftMonths(planA, who, 2, PRICE, 10_000);
        assertEq(sales.renewalsOf(planA, who), 0, "a gift is not a turn");
        vm.prank(who);
        sales.cancel(planA);
        vm.prank(who);
        sales.resume(planA, PRICE);
        assertEq(sales.renewalsOf(planA, who), 0, "cancel and resume are not turns");
        vm.prank(who);
        sales.subscribe(planA, PRICE, 10_000);
        assertEq(sales.renewalsOf(planA, who), 0, "paying again is not a turn");
        paid = _paidUntil(who);
        vm.warp(paid - 3 days);
        _renewBy(_assigned(who), who);
        assertEq(sales.renewalsOf(planA, who), 1);
        // a refused renewal (code 11, then code 10) leaves it
        vm.warp(_paidUntil(who) - 3 days);
        address a = _assigned(who);
        assertEq(_renewManyBy(_otherThan(a), who), 11);
        assertEq(sales.renewalsOf(planA, who), 1, "a reserved slot is not a turn");
        usd.setBlocked(who, true);
        assertEq(_renewManyBy(a, who), 10);
        assertEq(sales.renewalsOf(planA, who), 1, "a token that refuses is not a turn");
    }

    // ================================================== the list can never stop a renewal ==============================

    /// @dev The ways a list can answer `pick` that leave the slot open and nobody earning: a revert, burning all its gas, no
    /// code, one byte, 33 bytes, 64 bytes, the top bits dirty, a zero, a megabyte.
    function test_aListThatFailsToPickNeverReservesTheSlotNorStopsARenewal() public {
        HostileSet h = new HostileSet();
        _useList(address(h));
        (address who, uint64 paid) = _subscriber("h1");
        vm.warp(paid - 3 days);
        uint256 opWord = uint256(uint160(opA));
        HostileSet.Shape[7] memory shapes = [
            HostileSet.Shape.Revert,
            HostileSet.Shape.Burn,
            HostileSet.Shape.Short,
            HostileSet.Shape.Long33,
            HostileSet.Shape.Long64,
            HostileSet.Shape.Mega,
            HostileSet.Shape.Clean
        ];
        uint256[7] memory words = [opWord, opWord, opWord, opWord, opWord, opWord, opWord | (uint256(1) << 200)];
        uint256 snap = vm.snapshotState();
        for (uint256 viaBatch; viaBatch < 2; ++viaBatch) {
            // the cases that leave an open slot: each shape, then a clean zero, then no code at all
            for (uint256 i; i < shapes.length + 2; ++i) {
                if (i < shapes.length) h.setPick(shapes[i], words[i]);
                else if (i == shapes.length) h.setPick(HostileSet.Shape.Clean, 0);
                else vm.etch(address(h), "");
                assertEq(_assigned(who), address(0), "a failed pick holds no slot");
                uint256 pl0 = _platform();
                uint256 g = gasleft();
                if (viaBatch == 0) {
                    _renewBy(stranger, who);
                } else {
                    assertEq(_renewManyBy(stranger, who), 0);
                }
                assertLt(g - gasleft(), 400_000, "the list could not burn more than its cap");
                assertEq(_earnedByAll(), 0, "nobody earned");
                assertEq(_platform() - pl0, PLATFORM_FULL, "the platform kept its part");
                assertEq(sales.renewalsOf(planA, who), 1, "the renewal went through");
                vm.revertToState(snap);
                snap = vm.snapshotState();
            }
        }
    }

    /// @dev And the ways a list can answer `isOperator`: only a clean 32-byte one counts, and only a one.
    function test_aListThatAnswersIsOperatorBadlyNeverEarnsAndNeverStopsARenewal() public {
        HostileSet h = new HostileSet();
        _useList(address(h));
        (address who, uint64 paid) = _subscriber("h2");
        vm.warp(paid - 2 days);
        HostileSet.Shape[8] memory shapes = [
            HostileSet.Shape.Revert,
            HostileSet.Shape.Burn,
            HostileSet.Shape.Short,
            HostileSet.Shape.Long33,
            HostileSet.Shape.Long64,
            HostileSet.Shape.Mega,
            HostileSet.Shape.Clean,
            HostileSet.Shape.Clean
        ];
        uint256[8] memory words = [uint256(1), 1, 1, 1, 1, 1, 2, 0];
        uint256 snap = vm.snapshotState();
        for (uint256 viaBatch; viaBatch < 2; ++viaBatch) {
            for (uint256 i; i < shapes.length + 1; ++i) {
                if (i < shapes.length) h.setIs(shapes[i], words[i]);
                else vm.etch(address(h), "");
                uint256 pl0 = _platform();
                uint256 g = gasleft();
                if (viaBatch == 0) {
                    _renewBy(keeper, who);
                } else {
                    assertEq(_renewManyBy(keeper, who), 0);
                }
                assertLt(g - gasleft(), 400_000, "the list could not burn more than its cap");
                assertEq(sales.earnedOf(keeper), 0, "a list that answers badly makes nobody an operator");
                assertEq(_platform() - pl0, PLATFORM_FULL, "the platform kept its part");
                vm.revertToState(snap);
                snap = vm.snapshotState();
            }
        }
        // the control: a clean one earns
        h.setIs(HostileSet.Shape.Clean, 1);
        _renewBy(keeper, who);
        assertEq(sales.earnedOf(keeper), OP_PART, "a clean yes earns");
    }

    function test_aListThatPicksACleanAddressReservesTheSlotForIt() public {
        HostileSet h = new HostileSet();
        _useList(address(h));
        (address who, uint64 paid) = _subscriber("h3");
        vm.warp(paid - 3 days);
        h.setPick(HostileSet.Shape.Clean, uint256(uint160(opB)));
        assertEq(_assigned(who), opB);
        vm.prank(stranger);
        vm.expectRevert(AccessSales.SlotReserved.selector);
        sales.renew(planA, who);
        _renewBy(opB, who);
        assertEq(sales.earnedOf(opB), OP_PART);
    }

    function _useList(address list) internal {
        vm.prank(salesOwner);
        sales.proposeOperators(list);
        _warpBy(14 days);
        vm.prank(salesOwner);
        sales.applyOperators();
    }

    // ================================================== operatorFor and renewable ======================================

    function test_operatorForNamesWhoEarnsForFiftySubscribersAndIsEmptyAfterTheSlot() public {
        uint256 n = 50;
        address[] memory subs = new address[](n);
        uint64 paid;
        for (uint256 i; i < n; ++i) {
            (subs[i], paid) = _subscriber(string.concat("o", vm.toString(i)));
        }
        vm.warp(paid - 3 days);
        for (uint256 i; i < n; ++i) {
            (address predicted, uint64 endsAt) = sales.operatorFor(planA, subs[i]);
            assertEq(endsAt, paid - 2 days);
            assertEq(predicted, _four()[_expectedIndex(planA, subs[i], 0, 4)]);
            uint256 before = sales.earnedOf(predicted);
            _renewBy(predicted, subs[i]);
            assertEq(sales.earnedOf(predicted) - before, OP_PART, "the view named who earned");
        }
        // after the slot the view names nobody, with the end of the slot still given
        (address who2, uint64 paid2) = _subscriber("o-late");
        vm.warp(paid2 - 2 days);
        (address op, uint64 end2) = sales.operatorFor(planA, who2);
        assertEq(op, address(0));
        assertEq(end2, paid2 - 2 days);
        (op, end2) = sales.operatorFor(planA, makeAddr("never subscribed"));
        assertEq(op, address(0));
        assertEq(end2, 0);
    }

    function test_aCarveThatAppliesBetweenTheViewAndTheRenewalIsUsedByTheRenewal() public {
        vm.prank(salesOwner);
        sales.proposeCarve(400, 0);
        (address who, uint64 paid) = _subscriber("late-carve");
        vm.warp(paid - 3 days); // the notice (14 days) ran out long before this day
        // the keeper's view sees the old slice in force... then the owner applies the new one, then the renewal
        (,,,, uint64 due) = sales.carveOf();
        assertLe(due, _now());
        address a = _assigned(who);
        _expectRenewable(a, who, true, 0);
        vm.prank(salesOwner);
        sales.applyCarve();
        _renewBy(a, who);
        assertEq(sales.earnedOf(a), PRICE * 400 / 10_000, "the slice of the day of the renewal");
    }

    function test_aChangeOfTheListInsideASlotGivesTheSlotToSomeoneElseAndTheTakeoverOpensOnTime() public {
        // documentation test, not a guard: the owner of the list adds a fifth operator inside a slot.
        vm.prank(setOwner);
        set.queue(opE, true);
        address[] memory subs = new address[](24);
        uint64 paid;
        for (uint256 i; i < subs.length; ++i) {
            (subs[i], paid) = _subscriber(string.concat("m", vm.toString(i)));
        }
        vm.warp(paid - 3 days + 1 hours); // the queued add is long due
        address[] memory before = new address[](subs.length);
        for (uint256 i; i < subs.length; ++i) {
            before[i] = _assigned(subs[i]);
        }
        vm.prank(setOwner);
        set.applyChange(opE);
        uint256 moved = type(uint256).max;
        for (uint256 i; i < subs.length; ++i) {
            if (_assigned(subs[i]) != before[i] && moved == type(uint256).max) moved = i;
        }
        assertTrue(moved != type(uint256).max, "some turn moved to someone else");
        address now_ = _assigned(subs[moved]);
        assertEq(_renewManyBy(before[moved], subs[moved]), 11, "the old assignee is refused for this slot");
        _renewBy(now_, subs[moved]);
        assertEq(sales.earnedOf(now_), OP_PART, "the new one earns");
        // the takeover opens on time for everyone else
        vm.warp(paid - 2 days);
        uint256 other = moved == 0 ? 1 : 0;
        _renewBy(before[moved], subs[other]);
        assertEq(sales.earnedOf(before[moved]) > 0, true, "the old assignee earns as an operator in the takeover");
    }

    // ================================================== a pause across the slot =======================================

    function test_aPauseAcrossTheSlotDoesNotMoveTheSlot() public {
        (address who, uint64 paid) = _subscriber("pz");
        address a = _assigned(who);
        address b = _otherThan(a);
        vm.warp(paid - 3 days + 1 hours);
        vm.prank(salesOwner);
        sales.pause();
        vm.warp(paid - 2 days + 1 hours);
        vm.prank(salesOwner);
        sales.unpause();
        _warpBy(1);
        // the slot ended while the contract was paused: it is takeover now
        assertEq(_assigned(who), address(0));
        _renewBy(b, who);
        assertEq(sales.earnedOf(b), OP_PART, "an operator earns as in a takeover");
        // and a stranger could have renewed in the same second, earning nothing
    }

    function test_aPauseAcrossTheSlotLetsAStrangerRenewEarningNothing() public {
        (address who, uint64 paid) = _subscriber("pz2");
        vm.warp(paid - 3 days + 1 hours);
        vm.prank(salesOwner);
        sales.pause();
        vm.warp(paid - 2 days + 1 hours);
        vm.prank(salesOwner);
        sales.unpause();
        _warpBy(1);
        _renewBy(stranger, who);
        assertEq(_earnedByAll(), 0);
    }

    // ================================================== the batch =====================================================

    /// @dev One world for the batch and for the code-by-code tests: a person for every code, a caller that is an operator.
    struct World {
        address ok;
        address early;
        address late;
        address noSub;
        address notRenewing;
        address priceAboveMax;
        address lowBalance;
        address lowAllowance;
        address blocked;
        address reserved;
        address notOffered;
        address caller;
        uint64 reservedPaid;
    }

    function _world() internal returns (World memory w) {
        // the clock is B: `late` subscribes at B, the main group at B + 10 days (paid until B + 40 days), `reserved` at
        // B + 11 days (its slot is the day the group's takeover opens), `early` at B + 20 days; the test runs at B + 38 days
        w.late = makeAddr("w-late");
        _rich(w.late);
        _sub(w.late);
        _warpBy(10 days);
        address[7] memory main = [
            makeAddr("w-ok"),
            makeAddr("w-notRenewing"),
            makeAddr("w-priceAboveMax"),
            makeAddr("w-lowBalance"),
            makeAddr("w-lowAllowance"),
            makeAddr("w-blocked"),
            makeAddr("w-notOffered")
        ];
        for (uint256 i; i < main.length; ++i) {
            _rich(main[i]);
        }
        (w.ok, w.notRenewing, w.priceAboveMax, w.lowBalance, w.lowAllowance, w.blocked, w.notOffered) =
        (main[0], main[1], main[2], main[3], main[4], main[5], main[6]);
        for (uint256 i; i < 6; ++i) {
            _sub(main[i]);
        }
        // the plan whose subscription will be switched off: plan B
        vm.prank(founderB);
        sales.setSubscription(planB, PRICE);
        vm.prank(w.notOffered);
        sales.subscribe(planB, PRICE, 10_000);
        _warpBy(1 days);
        w.reserved = makeAddr("w-reserved");
        _rich(w.reserved);
        w.reservedPaid = _sub(w.reserved);
        _warpBy(9 days);
        w.early = makeAddr("w-early");
        _rich(w.early);
        _sub(w.early);
        w.noSub = makeAddr("w-noSub");
        vm.warp(w.reservedPaid - 3 days); // = B + 38 days: the main group's takeover opened at B + 38 days
        // make each person what it is
        vm.prank(w.notRenewing);
        sales.cancel(planA);
        vm.prank(w.priceAboveMax);
        sales.setMaxPrice(planA, PRICE - 1);
        vm.startPrank(w.lowBalance);
        usd.transfer(address(0xdead), usd.balanceOf(w.lowBalance));
        vm.stopPrank();
        vm.prank(w.lowAllowance);
        usd.approve(address(sales), 0);
        usd.setBlocked(w.blocked, true);
        vm.prank(founderB);
        sales.setSubscription(planB, 0);
        // the caller: an operator that is not the one whose turn it is for `reserved`
        w.caller = _otherThan(_assigned(w.reserved));
    }

    function _item(bytes32 plan, address who) internal pure returns (AccessSales.RenewItem memory) {
        return AccessSales.RenewItem(plan, who);
    }

    function test_aMixedBatchGivesEachItemItsOwnCodeAndChangesOnlyTheGoodOnes() public {
        World memory w = _world();
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](12);
        items[0] = _item(planA, w.ok); // 0
        items[1] = _item(planA, w.early); // 4 too early
        items[2] = _item(planA, w.late); // 5 too late
        items[3] = _item(planA, w.noSub); // 2
        items[4] = _item(planA, w.notRenewing); // 3
        items[5] = _item(planB, w.notOffered); // 6
        items[6] = _item(planA, w.priceAboveMax); // 7
        items[7] = _item(planA, w.lowBalance); // 8
        items[8] = _item(planA, w.lowAllowance); // 9
        items[9] = _item(planA, w.blocked); // 10: the token reverts
        items[10] = _item(planA, w.reserved); // 11
        items[11] = _item(planA, w.ok); // a duplicate: 4 (the first moved paidUntil)
        uint8[12] memory expected = [0, 4, 5, 2, 3, 6, 7, 8, 9, 10, 11, 4];

        address[10] memory refused = [
            w.early,
            w.late,
            w.noSub,
            w.notRenewing,
            w.priceAboveMax,
            w.lowBalance,
            w.lowAllowance,
            w.blocked,
            w.reserved,
            w.notOffered
        ];
        bytes32[10] memory before;
        for (uint256 i; i < refused.length; ++i) {
            before[i] = _person(refused[i]);
        }
        uint256 owed0 = sales.owedOf(planA);
        uint256 pl0 = _platform();
        // the list is asked once for the whole batch (the first item that gets past the slot)
        vm.expectCall(address(set), abi.encodeCall(IOperatorSet.isOperator, (w.caller)), 1);
        vm.prank(w.caller);
        uint8[] memory results = sales.renewMany(items);
        for (uint256 i; i < items.length; ++i) {
            assertEq(results[i], expected[i], string.concat("item ", vm.toString(i)));
        }
        assertEq(sales.earnedOf(w.caller), OP_PART, "the operator earned once, for the one that went through");
        assertEq(sales.owedOf(planA) - owed0, PRICE * 95 / 100, "and the creator was paid once");
        assertEq(_platform() - pl0, PLATFORM_FULL - OP_PART);
        assertEq(sales.renewalsOf(planA, w.ok), 1);
        for (uint256 i; i < refused.length; ++i) {
            assertEq(_person(refused[i]), before[i], "a refused item changed nothing");
        }
    }

    /// @dev What a refused renewal could touch of one subscriber: the record, the turn counter, dollars and allowance.
    function _person(address who) internal view returns (bytes32) {
        (uint64 paid, uint64 maxPrice, bool renewing) = sales.subscriptionOf(planA, who);
        (uint64 paidB,,) = sales.subscriptionOf(planB, who);
        return keccak256(
            abi.encode(
                paid,
                maxPrice,
                renewing,
                paidB,
                sales.renewalsOf(planA, who),
                usd.balanceOf(who),
                usd.allowance(who, address(sales))
            )
        );
    }

    function test_aBatchOfRefusalsWritesNothingAtAll() public {
        World memory w = _world();
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](10);
        items[0] = _item(planA, w.early);
        items[1] = _item(planA, w.late);
        items[2] = _item(planA, w.noSub);
        items[3] = _item(planA, w.notRenewing);
        items[4] = _item(planB, w.notOffered);
        items[5] = _item(planA, w.priceAboveMax);
        items[6] = _item(planA, w.lowBalance);
        items[7] = _item(planA, w.lowAllowance);
        items[8] = _item(planA, w.blocked);
        items[9] = _item(planA, w.reserved);
        // only the blocked person gets as far as "is the caller an operator?": the token refuses after that question
        vm.expectCall(address(set), abi.encodeCall(IOperatorSet.isOperator, (w.caller)), 1);
        vm.startStateDiffRecording();
        vm.prank(w.caller);
        uint8[] memory results = sales.renewMany(items);
        _assertNoWrites(vm.stopAndReturnStateDiff(), "a batch of refusals");
        uint8[10] memory expected = [4, 5, 2, 3, 6, 7, 8, 9, 10, 11];
        for (uint256 i; i < items.length; ++i) {
            assertEq(results[i], expected[i], string.concat("item ", vm.toString(i)));
        }
    }

    /// @dev The turn of `who`'s next renewal, worked out from the rule on its own: the set's pick of the hash seed, no renewals yet.
    function _turnOf(address who) internal view returns (address) {
        return set.pick(uint256(keccak256(abi.encode(planA, who))) >> 32);
    }

    function _missedByAll() internal view returns (uint256 sum) {
        address[4] memory ops = [opA, opB, opC, opD];
        for (uint256 i; i < ops.length; ++i) {
            (,, uint32 m,) = sales.tallyOf(ops[i]);
            sum += m;
        }
    }

    /// @dev B2: inside `renewMany` a refusal returns its code and goes on, so it is the only place a tally written too early
    /// would persist. Items refused with 4, 10 and 11 beside one good item: only the good one is served, and only the good
    /// one's turn is missed. The blocked item's turn belongs to an operator other than the caller, so counting it would show.
    function test_aBatchWithRefusedItemsTalliesOnlyTheItemThatWentThrough() public {
        World memory w = _world();
        address okTurn = _turnOf(w.ok);
        address blockedTurn = _turnOf(w.blocked);
        address reservedTurn = _turnOf(w.reserved);
        // a caller that holds none of the three turns (three turns leave at least one of the four operators)
        address[4] memory ops = [opA, opB, opC, opD];
        w.caller = address(0);
        for (uint256 i; i < ops.length && w.caller == address(0); ++i) {
            if (ops[i] != okTurn && ops[i] != blockedTurn && ops[i] != reservedTurn) w.caller = ops[i];
        }
        assertTrue(w.caller != address(0), "a caller that holds none of the turns");
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](4);
        items[0] = _item(planA, w.early); // 4
        items[1] = _item(planA, w.blocked); // 10: the token refuses after the pull is tried
        items[2] = _item(planA, w.reserved); // 11
        items[3] = _item(planA, w.ok); // 0
        vm.recordLogs();
        vm.prank(w.caller);
        uint8[] memory results = sales.renewMany(items);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertEq(results[0], 4);
        assertEq(results[1], 10);
        assertEq(results[2], 11);
        assertEq(results[3], 0);
        (uint128 earned, uint32 served, uint32 missed, uint64 last) = sales.tallyOf(w.caller);
        assertEq(uint256(earned), OP_PART, "one slice, for the one good item");
        assertEq(served, 1, "served once");
        assertEq(missed, 0);
        assertEq(last, _now());
        assertEq(_missedByAll(), 1, "one miss in all: the good item's turn, nobody's else");
        (,, uint32 okMissed,) = sales.tallyOf(okTurn);
        assertEq(okMissed, 1, "and it is the good item's operator");
        uint256 n;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(sales) && logs[i].topics[0] == AccessSales.Missed.selector) ++n;
        }
        assertEq(n, 1, "one Missed event");
    }

    function test_theListIsNotAskedAtAllWhenEveryItemIsRefusedBeforeTheQuestion() public {
        World memory w = _world();
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](9);
        items[0] = _item(planA, w.early);
        items[1] = _item(planA, w.late);
        items[2] = _item(planA, w.noSub);
        items[3] = _item(planA, w.notRenewing);
        items[4] = _item(planB, w.notOffered);
        items[5] = _item(planA, w.priceAboveMax);
        items[6] = _item(planA, w.lowBalance);
        items[7] = _item(planA, w.lowAllowance);
        items[8] = _item(planA, w.reserved); // asks `pick`, never `isOperator`
        vm.expectCall(address(set), abi.encodeCall(IOperatorSet.isOperator, (w.caller)), 0);
        vm.prank(w.caller);
        uint8[] memory results = sales.renewMany(items);
        assertEq(results.length, 9);
    }

    function test_aTokenThatRefusesByReturningFalseIsCodeTenToo() public {
        World memory w = _world();
        usd.setBlockedReturnsFalse(true);
        assertEq(_renewManyBy(w.caller, w.blocked), 10);
        vm.prank(w.caller);
        vm.expectRevert(AccessSales.TransferFailed.selector);
        sales.renew(planA, w.blocked);
    }

    function test_theBatchChecksPausedThenSizeThenRunsAnEmptyListAsEmpty() public {
        AccessSales.RenewItem[] memory big = new AccessSales.RenewItem[](51);
        AccessSales.RenewItem[] memory fifty = new AccessSales.RenewItem[](50);
        AccessSales.RenewItem[] memory none = new AccessSales.RenewItem[](0);
        vm.prank(keeper);
        vm.expectRevert(AccessSales.TooManyItems.selector);
        sales.renewMany(big);
        assertEq(sales.renewMany(none).length, 0, "an empty batch is an empty answer");
        vm.prank(keeper);
        assertEq(sales.renewMany(fifty).length, 50, "fifty is allowed (every item says no subscription)");
        vm.prank(salesOwner);
        sales.pause();
        vm.prank(keeper);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.renewMany(big); // paused first, before the size
        vm.prank(keeper);
        vm.expectRevert(AccessSales.Paused.selector);
        sales.renewMany(none);
    }

    function test_aTokenThatKeepsAFeeRevertsTheWholeCall() public {
        (address who, uint64 paid) = _subscriber("fee");
        vm.warp(paid - 2 days);
        usd.setFees(100, 0); // the receiver gets 1% less
        bytes32 before = _snap(who, opA);
        vm.prank(opA);
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        sales.renew(planA, who);
        AccessSales.RenewItem[] memory items = new AccessSales.RenewItem[](1);
        items[0] = _item(planA, who);
        vm.prank(opA);
        vm.expectRevert(AccessSales.TokenMisbehaved.selector);
        sales.renewMany(items);
        assertEq(_snap(who, opA), before, "nothing moved");
    }

    // ================================================== each code has its own error ====================================

    function test_everyRefusalCodeHasItsOwnError() public {
        World memory w = _world();
        uint256 snap = vm.snapshotState();
        bytes4[12] memory err;
        address[12] memory who;
        bytes32[12] memory plan;
        err[1] = AccessSales.Paused.selector;
        who[1] = w.ok;
        err[2] = AccessSales.NoSubscription.selector;
        who[2] = w.noSub;
        err[3] = AccessSales.NotRenewing.selector;
        who[3] = w.notRenewing;
        err[4] = AccessSales.TooEarly.selector;
        who[4] = w.early;
        err[5] = AccessSales.TooLate.selector;
        who[5] = w.late;
        err[6] = AccessSales.NotOffered.selector;
        who[6] = w.notOffered;
        err[7] = AccessSales.PriceAboveMax.selector;
        who[7] = w.priceAboveMax;
        err[8] = AccessSales.BalanceTooLow.selector;
        who[8] = w.lowBalance;
        err[9] = AccessSales.AllowanceTooLow.selector;
        who[9] = w.lowAllowance;
        err[10] = AccessSales.TransferFailed.selector;
        who[10] = w.blocked;
        err[11] = AccessSales.SlotReserved.selector;
        who[11] = w.reserved;
        for (uint256 c = 1; c <= 11; ++c) {
            plan[c] = c == 6 ? planB : planA;
        }
        for (uint256 c = 1; c <= 11; ++c) {
            if (c == 1) {
                vm.prank(salesOwner);
                sales.pause();
            }
            vm.startStateDiffRecording();
            vm.prank(w.caller);
            vm.expectRevert(err[c]);
            sales.renew(plan[c], who[c]);
            _assertNoWrites(vm.stopAndReturnStateDiff(), string.concat("code ", vm.toString(c)));
            vm.revertToState(snap);
            snap = vm.snapshotState();
        }
    }

    // ================================================== renew is a batch of one =======================================

    function test_renewIsTheSameAsABatchOfOne() public {
        (address who, uint64 paid) = _subscriber("twin");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        uint256 snap = vm.snapshotState();

        vm.recordLogs();
        _renewBy(a, who);
        Vm.Log[] memory logsOne = vm.getRecordedLogs();
        bytes32 stateOne = _snap(who, a);

        vm.revertToState(snap);
        vm.recordLogs();
        assertEq(_renewManyBy(a, who), 0);
        Vm.Log[] memory logsMany = vm.getRecordedLogs();
        assertEq(_snap(who, a), stateOne, "the same storage");
        assertEq(logsOne.length, logsMany.length, "the same number of events");
        for (uint256 i; i < logsOne.length; ++i) {
            assertEq(logsOne[i].emitter, logsMany[i].emitter);
            assertEq(logsOne[i].data, logsMany[i].data);
            assertEq(logsOne[i].topics.length, logsMany[i].topics.length);
            for (uint256 t; t < logsOne[i].topics.length; ++t) {
                assertEq(logsOne[i].topics[t], logsMany[i].topics[t]);
            }
        }
        assertGt(logsOne.length, 2, "dollars, Earned, Renewed");
    }

    function test_aTokenThatCallsBackIntoARenewalIsStoppedByTheLock() public {
        (address who, uint64 paid) = _subscriber("re1");
        (address other,) = _subscriber("re2");
        vm.warp(paid - 2 days);
        // while the dollars of `who` arrive, the token calls renew(other) as itself: a non-operator in the takeover, which
        // would go through if the contract were not busy
        usd.armCallback(address(sales), address(sales), abi.encodeCall(sales.renew, (planA, other)));
        _renewBy(opA, who);
        assertTrue(usd.callbackFired());
        assertFalse(usd.callbackOk(), "the nested renewal was refused");
        assertEq(bytes4(usd.callbackRet()), AccessSales.Reentrancy.selector);
        assertEq(sales.renewalsOf(planA, other), 0, "and did nothing");
        assertEq(sales.renewalsOf(planA, who), 1, "the outer one went through");
    }

    // ================================================== a token outage ================================================

    function test_aTokenOutageThenAPauseAndUnpauseReopensTheWindowForSevenDays() public {
        (address who, uint64 paid) = _subscriber("out");
        vm.warp(paid - 1 days);
        usd.setFalse(false, true); // every transfer returns false: the token is out
        // inside the window: renew says TransferFailed, a batch says 10, and nothing is written
        vm.prank(opA);
        vm.expectRevert(AccessSales.TransferFailed.selector);
        sales.renew(planA, who);
        vm.startStateDiffRecording();
        assertEq(_renewManyBy(opA, who), 10);
        _assertNoWrites(vm.stopAndReturnStateDiff(), "an outage");
        assertEq(sales.renewalsOf(planA, who), 0);
        // days go by: at paid + 8 days the window is closed
        vm.warp(paid + 8 days);
        vm.prank(opA);
        vm.expectRevert(AccessSales.TooLate.selector);
        sales.renew(planA, who);
        // the token recovers; the owner pauses and unpauses: the window reopens from that day
        usd.setFalse(false, false);
        vm.startPrank(salesOwner);
        sales.pause();
        sales.unpause();
        vm.stopPrank();
        uint256 reopened = _now();
        vm.warp(reopened + 7 days);
        _renewBy(opA, who);
        assertEq(_paidUntil(who), reopened + 7 days + 30 days, "the period restarts from the day of the renewal");
    }

    // ================================================== claiming ======================================================

    function test_claimEarnedPaysTheExactAmountToTheOperatorNotTheCaller() public {
        (address who, uint64 paid) = _subscriber("cl");
        vm.warp(paid - 2 days);
        _renewBy(opA, who);
        uint256 balSales = usd.balanceOf(address(sales));
        vm.expectEmit(true, false, false, true);
        emit AccessSales.FeesClaimed(opA, OP_PART);
        vm.prank(stranger);
        assertEq(sales.claimEarned(opA), OP_PART);
        assertEq(usd.balanceOf(opA), OP_PART, "the operator was paid");
        assertEq(usd.balanceOf(stranger), 0, "not the caller");
        assertEq(usd.balanceOf(address(sales)), balSales - OP_PART);
        assertEq(sales.earnedOf(opA), 0);
        vm.expectRevert(AccessSales.NothingToClaim.selector);
        sales.claimEarned(opA);
    }

    function test_claimEarnedWorksWhilePausedAndABlockedOperatorBlocksOnlyItself() public {
        (address who, uint64 paid) = _subscriber("cl2");
        (address who2,) = _subscriber("cl3");
        vm.warp(paid - 2 days);
        _renewBy(opA, who);
        _renewBy(opB, who2);
        vm.prank(salesOwner);
        sales.pause();
        usd.setBlocked(opA, true);
        vm.expectRevert(bytes("blocked"));
        sales.claimEarned(opA);
        assertEq(sales.earnedOf(opA), OP_PART, "a refused claim restores what it zeroed");
        sales.claimEarned(opB);
        assertEq(usd.balanceOf(opB), OP_PART, "another operator is paid, paused or not");
    }

    function test_aTokenThatCallsBackIntoAClaimIsStoppedByTheLock() public {
        (address who, uint64 paid) = _subscriber("cl4");
        vm.warp(paid - 2 days);
        _renewBy(opA, who);
        usd.armCallback(opA, address(sales), abi.encodeCall(sales.claimEarned, (opA)));
        sales.claimEarned(opA);
        assertTrue(usd.callbackFired());
        assertFalse(usd.callbackOk());
        assertEq(bytes4(usd.callbackRet()), AccessSales.Reentrancy.selector);
        assertEq(usd.balanceOf(opA), OP_PART, "paid once");
    }

    // ================================================== helpers =======================================================

    function _renewableAs(address by, address who) internal returns (bool ok, uint8 reason) {
        vm.prank(by);
        return sales.renewable(planA, who);
    }

    function _expectRenewable(address by, address who, bool ok, uint8 code) internal {
        (bool got, uint8 reason) = _renewableAs(by, who);
        assertEq(got, ok, "renewable ok");
        assertEq(reason, code, "renewable code");
    }
}
