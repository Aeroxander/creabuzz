// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {AccessSales} from "../src/AccessSales.sol";
import {IOperatorSet} from "../src/IOperatorSet.sol";
import {AccessSalesOperatorsBase} from "./AccessSalesOperatorsBase.sol";
import {HostileSet} from "./AccessSalesOperatorMocks.sol";

/// @notice The per-operator tally (docs/next-version/LOCK-AND-KEEPER.md, B2): `served` and `lastServedAt` rise when an
/// operator renews for someone else and earns a slice, `missed` rises for the operator a turn was assigned to when someone else
/// makes it after the first day, and `Missed` records each one. It is advice for people and apps, so no rule reads it, and
/// each test here asserts the stored numbers, the events and the selectors, never "a refused call wrote nothing" (a revert
/// undoes every write whatever the production code does, so such a test cannot fail and protects nothing). Where the order of
/// two conditions matters, the test gives both bad inputs at once. Each guard was broken once on its production line and the
/// named test seen red (the report lists them).
contract AccessSalesTallyTest is AccessSalesOperatorsBase {
    /// @dev `_tally` is the 26th slot of `AccessSales` (`forge inspect AccessSales storage-layout`): the saturation tests write
    /// the packed word directly, and `_poke` proves the layout it assumes by reading the result back through `tallyOf`.
    uint256 internal constant TALLY_SLOT = 25;

    // ---- helpers

    /// @dev A fresh subscriber to plan A whose first renewal belongs to `op` (the round robin gives each of the four every
    /// fourth address; the clock does not move).
    function _subAssignedTo(address op, string memory prefix) internal returns (address who, uint64 paid) {
        for (uint256 i; i < 60; ++i) {
            (who, paid) = _subscriber(string.concat(prefix, vm.toString(i)));
            if (_assigned(who) == op) return (who, paid);
        }
        revert("no subscriber was given to that operator in 60 tries");
    }

    function _tallyOf(address who)
        internal
        view
        returns (uint256 earned, uint256 served, uint256 missed, uint256 lastServedAt)
    {
        (uint128 e, uint32 s, uint32 m, uint64 l) = sales.tallyOf(who);
        return (e, s, m, l);
    }

    function _count(Vm.Log[] memory logs, bytes32 topic0) internal view returns (uint256 n) {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(sales) && logs[i].topics[0] == topic0) ++n;
        }
    }

    /// @dev Write `who`'s packed tally word and prove the layout assumed here by reading it back.
    function _poke(address who, uint128 earned, uint32 served, uint32 missed, uint64 lastServedAt) internal {
        bytes32 slot = keccak256(abi.encode(who, TALLY_SLOT));
        uint256 word =
            uint256(earned) | (uint256(served) << 128) | (uint256(missed) << 160) | (uint256(lastServedAt) << 192);
        vm.store(address(sales), slot, bytes32(word));
        (uint128 e, uint32 s, uint32 m, uint64 l) = sales.tallyOf(who);
        assertTrue(e == earned && s == served && m == missed && l == lastServedAt, "the tally slot layout changed");
    }

    // ================================================== served ========================================================

    function test_anAssignedRenewalInItsSlotIsServedAndStampsTheTime() public {
        (address who, uint64 paid) = _subscriber("sv1");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        vm.recordLogs();
        vm.expectEmit(true, true, true, true, address(sales));
        emit AccessSales.Earned(a, planA, who, OP_PART, ROLE_SLOT);
        _renewBy(a, who);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(a);
        assertEq(earned, OP_PART, "earned");
        assertEq(served, 1, "served");
        assertEq(missed, 0, "missed");
        assertEq(last, _now(), "lastServedAt is the block time of the service");
        assertEq(sales.earnedOf(a), OP_PART, "earnedOf reads the same word");
        assertEq(_count(logs, AccessSales.Missed.selector), 0, "no Missed event for a renewal in its own slot");
    }

    /// @dev The renewal an operator makes in its own first day asks the list once (to learn who holds the turn), never a second
    /// time for the tally: the first-day test of `_noteMiss` is what keeps it so (a gas saving that changes no answer, so only a
    /// count of the calls can see it).
    function test_aRenewalInTheFirstDayAsksTheListOnceNotTwice() public {
        (address who, uint64 paid) = _subscriber("sv1b");
        (address who2,) = _subscriber("sv1c");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        // one question per renewal, two renewals: with the first-day test gone the assigned operator's renewal asks twice
        vm.expectCall(address(set), abi.encodePacked(IOperatorSet.pick.selector), 2);
        _renewBy(a, who);
        _renewBy(who2, who2);
    }

    function test_theTakeoverIsServedByTheOperatorWhoMadeItAndMissedByTheOneWhoHadTheTurn() public {
        (address who, uint64 paid) = _subscriber("sv2");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        address b = _otherThan(a);
        vm.warp(paid - 2 days);
        vm.recordLogs();
        vm.expectEmit(true, true, true, true, address(sales));
        emit AccessSales.Missed(a, planA, who, b);
        _renewBy(b, who);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (uint256 earnedB, uint256 servedB, uint256 missedB, uint256 lastB) = _tallyOf(b);
        assertEq(earnedB, OP_PART, "B earned as in any takeover");
        assertEq(servedB, 1, "B served");
        assertEq(missedB, 0, "B did not miss anything");
        assertEq(lastB, _now(), "B's last service is now");
        (uint256 earnedA, uint256 servedA, uint256 missedA, uint256 lastA) = _tallyOf(a);
        assertEq(earnedA, 0, "A earned nothing");
        assertEq(servedA, 0, "A served nothing");
        assertEq(missedA, 1, "A missed its turn once");
        assertEq(lastA, 0, "A never served");
        assertEq(_count(logs, AccessSales.Missed.selector), 1, "exactly one Missed event");
    }

    function test_theMissedEventNamesTheOperatorThePlanTheSubscriberAndWhoRenewed() public {
        (address who, uint64 paid) = _subscriber("sv2b");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        vm.warp(paid - 2 days);
        vm.recordLogs();
        _renewBy(stranger, who); // not an operator: still takes the turn
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != AccessSales.Missed.selector) continue;
            found = true;
            assertEq(logs[i].emitter, address(sales));
            assertEq(address(uint160(uint256(logs[i].topics[1]))), a, "operator");
            assertEq(logs[i].topics[2], planA, "plan");
            assertEq(address(uint160(uint256(logs[i].topics[3]))), who, "subscriber");
            assertEq(abi.decode(logs[i].data, (address)), stranger, "by");
        }
        assertTrue(found, "a Missed event");
    }

    function test_aStrangerWhoRenewsAfterTheSlotEarnsNothingAndTheAssignedOperatorMissed() public {
        (address who, uint64 paid) = _subscriber("sv3");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        vm.warp(paid - 2 days);
        _renewBy(stranger, who);
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(stranger);
        assertEq(earned + served + missed + last, 0, "a non-operator has no tally");
        (,, uint256 missedA,) = _tallyOf(a);
        assertEq(missedA, 1, "the assigned operator missed a turn a stranger took");
    }

    function test_anOperatorWhoTakesOverItsOwnTurnServesAndDoesNotMiss() public {
        (address who, uint64 paid) = _subscriber("sv4");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        vm.warp(paid - 2 days);
        vm.recordLogs();
        _renewBy(a, who); // late, but it is still its own turn
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (, uint256 served, uint256 missed,) = _tallyOf(a);
        assertEq(served, 1, "served in the takeover");
        assertEq(missed, 0, "not a miss: the caller is the assigned operator");
        assertEq(_count(logs, AccessSales.Missed.selector), 0, "no Missed event");
    }

    function test_theSubscriberRenewingInTheSlotCountsNobody() public {
        (address who, uint64 paid) = _subscriber("sv5");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        vm.recordLogs();
        _renewBy(who, who);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(a);
        assertEq(earned + served + missed + last, 0, "the turn was spent by the subscriber: not a miss");
        assertEq(_count(logs, AccessSales.Missed.selector), 0);
        (earned, served, missed, last) = _tallyOf(who);
        assertEq(earned + served + missed + last, 0, "and the subscriber earned and served nothing");
    }

    function test_theSubscriberRenewingAfterTheSlotCountsNobody() public {
        (address who, uint64 paid) = _subscriber("sv6");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        vm.warp(paid - 2 days);
        vm.recordLogs();
        _renewBy(who, who); // a fan who pressed Renew themself
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(a);
        assertEq(earned + served + missed + last, 0, "a subscriber renewing themself is not an operator's miss");
        assertEq(_count(logs, AccessSales.Missed.selector), 0);
    }

    /// @dev The last seconds of the window, the late end: still a takeover, still a miss for the one who had the turn.
    function test_aRenewalOnTheLastDayStillCountsTheMiss() public {
        (address who, uint64 paid) = _subscriber("sv7");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        vm.warp(paid + 7 days); // the inclusive late edge
        _renewBy(stranger, who);
        (,, uint256 missed,) = _tallyOf(a);
        assertEq(missed, 1);
    }

    function test_anOperatorRenewingItsOwnSubscriptionEarnsButIsNotServed() public {
        _rich(opA);
        vm.prank(opA);
        sales.subscribe(planA, type(uint256).max, 10_000);
        uint64 paid = _paidUntil(opA);
        // walk the round robin (each renewal by the subscriber moves the turn on) until the turn is opA's own
        for (uint256 i; i < 6 && _assignedAt(opA, paid) != opA; ++i) {
            vm.warp(paid - 3 days);
            _renewBy(opA, opA);
            paid = _paidUntil(opA);
        }
        vm.warp(paid - 3 days);
        assertEq(_assigned(opA), opA, "the turn is its own");
        (uint256 earned0, uint256 served0,, uint256 last0) = _tallyOf(opA);
        assertEq(earned0, 0, "nothing was earned while walking the turn (the subscriber spends the slot)");
        vm.expectEmit(true, true, true, true, address(sales));
        emit AccessSales.Earned(opA, planA, opA, OP_PART, ROLE_SLOT);
        _renewBy(opA, opA);
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(opA);
        assertEq(earned, OP_PART, "it earns on its own renewal");
        assertEq(served, served0, "but that is not service to anyone else");
        assertEq(last, last0, "and the time of its last service does not move");
        assertEq(missed, 0);
    }

    function test_anOperatorRenewingItsOwnSubscriptionInTheTakeoverEarnsButIsNotServed() public {
        _rich(opB);
        vm.prank(opB);
        sales.subscribe(planA, type(uint256).max, 10_000);
        uint64 paid = _paidUntil(opB);
        vm.warp(paid - 2 days);
        _renewBy(opB, opB);
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(opB);
        assertEq(earned, OP_PART, "role 2: it earns");
        assertEq(served + last, 0, "but a person's own renewal is not service");
        assertEq(missed, 0);
    }

    /// @dev The owner of the contract's own view of who holds a turn, at a given paid time of someone's subscription: used
    /// only to stop the walk above (the real view is zero after the slot, so the test reads it just before the slot).
    function _assignedAt(address who, uint64 paid) internal returns (address op) {
        uint256 snap = vm.snapshotState();
        vm.warp(paid - 3 days);
        op = _assigned(who);
        vm.revertToState(snap);
    }

    // ================================================== a pause is not a miss =========================================

    function _paused(string memory name, uint256 unpauseAt)
        internal
        returns (address who, uint64 paid, address a, address b)
    {
        (who, paid) = _subscriber(name);
        vm.warp(paid - 3 days - 2 days);
        a = _assigned(who);
        b = _otherThan(a);
        vm.prank(salesOwner);
        sales.pause();
        vm.warp(paid - unpauseAt);
        vm.prank(salesOwner);
        sales.unpause();
    }

    function test_aPauseThatCutIntoTheSlotNeverBlamesTheOperator() public {
        (address who, uint64 paid, address a, address b) = _paused("pz1", 3 days - 1 hours); // unpaused inside the slot
        vm.warp(paid - 2 days);
        vm.recordLogs();
        _renewBy(b, who);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (,, uint256 missedA,) = _tallyOf(a);
        assertEq(missedA, 0, "the contract was paused while the slot ran: nobody could renew");
        assertEq(_count(logs, AccessSales.Missed.selector), 0, "and no Missed event");
        (, uint256 servedB,,) = _tallyOf(b);
        assertEq(servedB, 1, "the takeover is still service");
    }

    function test_aPauseThatEndedBeforeTheSlotStartedStillCountsTheMiss() public {
        (address who, uint64 paid, address a, address b) = _paused("pz2", 3 days + 1 hours); // unpaused before the slot opens
        vm.warp(paid - 2 days);
        _renewBy(b, who);
        (,, uint256 missedA,) = _tallyOf(a);
        assertEq(missedA, 1, "a slot that lay wholly after the unpause counts");
    }

    function test_theSlotThatOpensTheSecondOfTheUnpauseCountsAndOneSecondLaterDoesNot() public {
        // exactly at the start of the slot: `paidUntil == unpausedAt + RENEW_EARLY`, the whole slot lay after the unpause
        (address who, uint64 paid, address a, address b) = _paused("pz3", 3 days);
        vm.warp(paid - 2 days);
        _renewBy(b, who);
        (,, uint256 missedA,) = _tallyOf(a);
        assertEq(missedA, 1, "inclusive edge: counted");

        // one second into the slot
        (address who2, uint64 paid2,, address b2) = _paused("pz4", 3 days - 1);
        uint256 before = missedAll();
        vm.warp(paid2 - 2 days);
        _renewBy(b2, who2);
        assertEq(missedAll(), before, "one second inside the slot at the unpause: not counted");
    }

    function missedAll() internal view returns (uint256 sum) {
        address[5] memory all = [opA, opB, opC, opD, opE];
        for (uint256 i; i < all.length; ++i) {
            (,, uint32 m,) = sales.tallyOf(all[i]);
            sum += m;
        }
    }

    // ================================================== when nobody has the turn ======================================

    function test_withNoSetNoMissAndTheSetIsNeverAsked() public {
        _install(200, 0, address(0));
        (address who, uint64 paid) = _subscriber("ns1");
        vm.warp(paid - 2 days);
        vm.expectCall(address(set), abi.encodePacked(IOperatorSet.pick.selector), 0);
        vm.recordLogs();
        _renewBy(stranger, who);
        assertEq(_count(vm.getRecordedLogs(), AccessSales.Missed.selector), 0);
        assertEq(missedAll(), 0);
    }

    function test_withASliceOfZeroNoMissAndNoQuestionIsAsked() public {
        _install(0, 0, address(set));
        (address who, uint64 paid) = _subscriber("ns2");
        vm.warp(paid - 2 days);
        vm.expectCall(address(set), abi.encodePacked(IOperatorSet.pick.selector), 0);
        vm.recordLogs();
        _renewBy(stranger, who);
        assertEq(_count(vm.getRecordedLogs(), AccessSales.Missed.selector), 0);
        assertEq(missedAll(), 0);
    }

    function test_aPickThatFailsOrAnswersZeroIsNoMissAndNeverStopsTheRenewal() public {
        HostileSet h = new HostileSet();
        _install(200, 0, address(h));
        (address who, uint64 paid) = _subscriber("ns3");
        vm.warp(paid - 2 days);
        uint256 snap = vm.snapshotState();

        h.setPick(HostileSet.Shape.Revert, 0);
        vm.expectCall(address(h), abi.encodePacked(IOperatorSet.pick.selector), 3); // asked once by each of the three renewals below
        vm.recordLogs();
        _renewBy(stranger, who);
        assertEq(_count(vm.getRecordedLogs(), AccessSales.Missed.selector), 0, "a pick that reverts");
        assertEq(sales.renewalsOf(planA, who), 1, "the renewal went through");

        vm.revertToState(snap);
        h.setPick(HostileSet.Shape.Clean, 0);
        vm.recordLogs();
        _renewBy(stranger, who);
        assertEq(_count(vm.getRecordedLogs(), AccessSales.Missed.selector), 0, "a pick that answers zero");
        assertEq(sales.renewalsOf(planA, who), 1);

        vm.revertToState(snap);
        h.setPick(HostileSet.Shape.Short, 1); // a short answer is not believed
        vm.recordLogs();
        _renewBy(stranger, who);
        assertEq(_count(vm.getRecordedLogs(), AccessSales.Missed.selector), 0, "a pick that answers one byte");
        assertEq(sales.renewalsOf(planA, who), 1);
    }

    function test_aNormalMissAsksThePickOnceAndTheSetsMembershipNotAtAll() public {
        (address who, uint64 paid) = _subscriber("ns4");
        vm.warp(paid - 2 days);
        vm.expectCall(address(set), abi.encodePacked(IOperatorSet.pick.selector), 1);
        _renewBy(stranger, who);
        assertEq(missedAll(), 1);
    }

    // ================================================== refusals write nothing in a batch =============================

    function test_aRenewalThatIsRefusedEarlyInASlotWithAWrongCallerCountsNothing() public {
        (address who, uint64 paid) = _subscriber("rf1");
        vm.warp(paid - 3 days);
        vm.prank(stranger);
        vm.expectRevert(AccessSales.SlotReserved.selector);
        sales.renew(planA, who);
        assertEq(missedAll(), 0);
        (uint256 e, uint256 s, uint256 m, uint256 l) = _tallyOf(stranger);
        assertEq(e + s + m + l, 0);
    }

    // ================================================== a claim keeps the counts ======================================

    function test_claimingZeroesTheEarningsAndKeepsEveryCount() public {
        (address s1, uint64 paid) = _subAssignedTo(opA, "cl1-");
        (address s2,) = _subAssignedTo(opA, "cl2-");
        vm.warp(paid - 3 days);
        _renewBy(opA, s1); // served
        vm.warp(paid - 2 days);
        _renewBy(opB, s2); // opA missed s2's turn
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(opA);
        assertEq(earned, OP_PART);
        assertEq(served, 1);
        assertEq(missed, 1);
        assertGt(last, 0);
        assertEq(sales.claimEarned(opA), OP_PART);
        (uint256 e2, uint256 s3, uint256 m2, uint256 l2) = _tallyOf(opA);
        assertEq(e2, 0, "the earnings are paid out");
        assertEq(s3, served, "served stays");
        assertEq(m2, missed, "missed stays");
        assertEq(l2, last, "the time of its last service stays");
        assertEq(sales.earnedOf(opA), 0);
    }

    // ================================================== saturation ====================================================

    function test_servedStopsAtTheTopOfItsRangeAndTheRenewalStillGoesThrough() public {
        (address who, uint64 paid) = _subscriber("sat1");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        _poke(a, 0, type(uint32).max, 7, 123);
        _renewBy(a, who);
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(a);
        assertEq(served, type(uint32).max, "saturated, never wrapped to zero and never reverted");
        assertEq(earned, OP_PART, "the money still moved");
        assertEq(missed, 7, "the other counts are untouched");
        assertEq(last, _now(), "the time still moves");
        assertEq(sales.renewalsOf(planA, who), 1);
    }

    function test_missedStopsAtTheTopOfItsRangeAndTheTakeoverStillGoesThrough() public {
        (address who, uint64 paid) = _subscriber("sat2");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        _poke(a, 5, 9, type(uint32).max, 77);
        vm.warp(paid - 2 days);
        vm.recordLogs();
        _renewBy(_otherThan(a), who);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (uint256 earned, uint256 served, uint256 missed, uint256 last) = _tallyOf(a);
        assertEq(missed, type(uint32).max, "saturated");
        assertEq((earned << 64) | (served << 32) | last, (5 << 64) | (9 << 32) | 77, "nothing else of A's word moved");
        assertEq(_count(logs, AccessSales.Missed.selector), 1, "the event still says it");
        assertEq(sales.renewalsOf(planA, who), 1, "and the renewal went through");
    }

    // ================================================== the views agree ===============================================

    function test_earnedOfIsTheEarnedWordOfTheTally() public {
        (address who, uint64 paid) = _subscriber("vw1");
        vm.warp(paid - 3 days);
        address a = _assigned(who);
        _renewBy(a, who);
        (uint128 earned,,,) = sales.tallyOf(a);
        assertEq(uint256(earned), sales.earnedOf(a));
        // an address that never did anything reads all zeros
        (uint128 e, uint32 s, uint32 m, uint64 l) = sales.tallyOf(makeAddr("nobody"));
        assertEq(uint256(e) + s + m + l, 0);
    }
}
