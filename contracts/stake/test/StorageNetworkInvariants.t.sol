// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {NetworkBase} from "./helpers/NetworkBase.sol";
import {NetworkHandler} from "./helpers/NetworkHandler.sol";
import {StorageNetwork} from "../src/StorageNetwork.sol";

/// @notice The rules that hold after any sequence of deals, seats, proofs (right and wrong), misses, evictions, cleared
/// seats, closes, takedowns, stake coming and going, a Share changing in value, and time passing: three operators, one payer and
/// one watcher on Creaton's real pot.
contract StorageNetworkInvariantsTest is NetworkBase {
    NetworkHandler internal h;
    address internal op3 = makeAddr("op3");

    function setUp() public override {
        super.setUp();
        t.forceShares(op3, 3000e18); // little: often short of what a seat needs
        _force(103_000e6, 103_000e6, 0, 0, 0); // still one dollar a Share
        _stake(op1, 8000e18);
        _stake(op2, 2500e18);
        _stake(op3, 1200e18);
        address[] memory ops = new address[](3);
        (ops[0], ops[1], ops[2]) = (op1, op2, op3);
        h = new NetworkHandler(net, t, usd, moderator, ops);
        targetContract(address(h));
    }

    /// @notice A step broke a rule it checks itself (see `NetworkHandler`).
    function invariant_noStepBrokeARule() public view {
        assertEq(h.violation(), "");
    }

    /// @notice Every dollar the network holds is for an open deal or owed to the pot, and no more is counted than held.
    function invariant_networkDollarsAreForDealsOrThePot() public view {
        _assertNetworkConserved();
    }

    /// @notice Dollars are neither made nor lost: what payers put in is still held, was paid for proofs, went to the pot
    /// (or is owed to it), or went back to payers.
    function invariant_dollarsInAreDollarsOut() public view {
        assertEq(h.ghostPaidIn(), net.held() + h.ghostToOperators() + h.ghostFees() + h.ghostRefunded());
        assertEq(h.ghostFees(), net.feesOwed() + h.ghostSwept());
    }

    /// @notice What is held is the sum over deals; a deal holds its payment less one price per proof paid, never pays for
    /// more proofs than it has seat-periods, and a closed deal holds nothing and has no seat taken.
    function invariant_dealsAddUp() public view {
        uint256 sum;
        uint256 n = net.dealCount();
        for (uint256 id; id < n; ++id) {
            StorageNetwork.Deal memory d = net.dealOf(id);
            sum += d.left;
            uint256 total = uint256(d.price) * d.periods * d.replicas;
            uint256 proofs = h.ghostProofs(id);
            assertLe(proofs, uint256(d.periods) * d.replicas, "more proofs paid than seat-periods");
            if (d.closed) {
                assertEq(d.left, 0, "a closed deal holds dollars");
            } else {
                assertEq(d.left, total - d.price * proofs, "a deal holds other than its payment less its proofs");
            }
        }
        assertEq(sum, net.held());
    }

    /// @notice An open deal can always pay every period its seats may still prove.
    function invariant_aDealCanPayEveryProofStillToCome() public view {
        uint256 n = net.dealCount();
        for (uint256 id; id < n; ++id) {
            StorageNetwork.Deal memory d = net.dealOf(id);
            if (d.closed) continue;
            uint64 last = d.first + d.periods - 1;
            uint256 toCome;
            for (uint256 i; i < d.replicas; ++i) {
                StorageNetwork.Seat memory s = net.seatOf(id, i);
                if (s.operator != address(0) && s.next <= last) toCome += last - s.next + 1;
            }
            assertGe(d.left, d.price * toCome, "a deal cannot pay its seats");
        }
    }

    /// @notice A seat that is held on a deal that still runs always has a period left to prove: a finished seat never
    /// lingers where it could be slashed or count against its operator.
    function invariant_aHeldSeatHasSomethingLeftToProve() public view {
        uint256 n = net.dealCount();
        for (uint256 id; id < n; ++id) {
            StorageNetwork.Deal memory d = net.dealOf(id);
            for (uint256 i; i < d.replicas; ++i) {
                StorageNetwork.Seat memory s = net.seatOf(id, i);
                if (s.operator != address(0)) {
                    assertLe(s.next, d.first + d.periods - 1, "a finished seat is still held");
                }
            }
        }
    }

    /// @notice An operator that holds no seat needs no CREATE, and one that never asked stake back and was never slashed
    /// (nor left under the minimum by one) has all the CREATE its seats needed.
    function invariant_neededFollowsTheSeatsHeld() public view {
        for (uint256 k; k < h.opCount(); ++k) {
            address o = h.opAt(k);
            if (net.committed(o) == 0) assertEq(net.needed(o), 0, "CREATE needed for no seat");
            if (!h.loweredStake(o)) assertGe(stk.weightOf(o), net.needed(o), "more CREATE needed than was ever there");
        }
    }

    /// @notice The handler's steps reach the contract: every kind of step does its work in one plain sequence. Without
    /// this a step that quietly always reverts (a prank used up, a wait that is too long) leaves the rules above
    /// checked on nothing.
    function test_theHandlersStepsReachTheContract() public {
        h.open(2, 2, 3, 20e6); // deal 0: the three-chunk file, two seats, three periods
        h.open(0, 1, 2, 20e6); // deal 1: the one-chunk file
        h.accept(0, 0);
        h.accept(1, 0);
        h.accept(0, 1);
        for (uint256 i; i < 3; ++i) {
            h.warp(1 days);
            h.proveAll(1);
        }
        assertGe(h.proofsPaid(), 5, "proofs");
        assertGe(h.seatsFinished(), 1, "finished seats");
        // a third deal, taken and then left to miss
        h.open(1, 1, 4, 20e6);
        h.accept(0, 2);
        h.warp(30 hours);
        h.warp(30 hours);
        h.miss(2, 0);
        assertEq(h.misses(), 1, "misses");
        h.payOut(1);
        assertEq(h.payOuts(), 1, "pay-outs");
        // a fourth, stopped by a takedown, cleared and closed
        h.open(0, 1, 5, 20e6);
        h.accept(1, 3);
        h.deny(0, true, 0);
        assertEq(h.takedowns(), 1, "takedowns");
        h.release(1, 3);
        assertEq(h.releases(), 1, "releases");
        h.close(3);
        assertEq(h.stoppedCloses(), 1, "closes of stopped deals");
        // a fifth, whose operator asks its stake back
        h.open(2, 1, 6, 250e6);
        h.accept(0, 4);
        h.unstake(0, 0, true);
        // ... waits out the wait and takes it: the seat can still be cleared, with nothing left in the wait
        h.warpPastWait(0);
        h.withdraw(0);
        assertEq(h.withdrawals(), 1, "withdrawals");
        (uint256 active, uint256 leaving,) = stk.operatorOf(op1);
        assertEq(active + leaving, 0);
        h.evict(4, 0);
        assertEq(h.evictions(), 1, "evictions");
        // what the payout keeps goes to the pot
        h.fillReserve(2000e6);
        h.sweepReserve();
        assertEq(h.reserveSweeps(), 1, "sweeps of the payout");
        // a step that is refused leaves nothing behind: an open for the file that was taken down, then a step that
        // needs its own prank
        uint256 deals = net.dealCount();
        try h.open(0, 1, 1, 20e6) {
            revert("an open for a denied file went through");
        } catch {}
        h.open(1, 1, 2, 20e6);
        h.accept(1, deals);
        assertEq(net.seatOf(deals, 0).operator, op2);
        assertEq(h.violation(), "");
    }

    /// @notice What an operator has promised is the sum of the penalties of the seats it holds, the CREATE set aside is the
    /// sum over those seats, an operator holds at most one seat on a deal, and no seat is held on a closed deal.
    function invariant_promisesAreTheSeatsHeld() public view {
        uint256 n = net.dealCount();
        for (uint256 k; k < h.opCount(); ++k) {
            address o = h.opAt(k);
            uint256 promised;
            uint256 setAside;
            for (uint256 id; id < n; ++id) {
                StorageNetwork.Deal memory d = net.dealOf(id);
                uint256 seats;
                for (uint256 i; i < d.replicas; ++i) {
                    StorageNetwork.Seat memory st = net.seatOf(id, i);
                    if (st.operator == address(0)) assertEq(st.needs, 0, "an empty seat sets CREATE aside");
                    if (st.operator != o) continue;
                    ++seats;
                    setAside += st.needs;
                }
                assertLe(seats, 1, "two seats on one deal");
                if (d.closed) assertEq(seats, 0, "a seat on a closed deal");
                promised += seats * d.penalty;
            }
            assertEq(promised, net.committed(o));
            assertEq(setAside, net.needed(o), "CREATE set aside is not the sum over the seats held");
        }
    }

    /// @notice The stake holds exactly the live and waiting stake, and nobody has weight below the minimum.
    function invariant_stakeAddsUp() public view {
        assertEq(shares.balanceOf(address(stk)), stk.totalActive() + stk.totalLeaving());
        for (uint256 k; k < h.opCount(); ++k) {
            uint256 w = stk.weightOf(h.opAt(k));
            assertTrue(w == 0 || w >= MIN, "weight below the minimum");
        }
    }
}
