// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {NetworkBase} from "./helpers/NetworkBase.sol";
import {NetworkHandler} from "./helpers/NetworkHandler.sol";
import {StorageNetwork} from "../src/StorageNetwork.sol";

/// @notice The rules that hold after any sequence of deals, seats, proofs (right and wrong), misses, evictions, releases,
/// closes, takedowns, stake coming and going, a Share changing in value, and time passing: three operators, one payer and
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

    /// @notice What an operator has promised is the sum of the penalties of the seats it holds, an operator holds at most
    /// one seat on a deal, and no seat is held on a closed deal.
    function invariant_promisesAreTheSeatsHeld() public view {
        uint256 n = net.dealCount();
        for (uint256 k; k < h.opCount(); ++k) {
            address o = h.opAt(k);
            uint256 promised;
            for (uint256 id; id < n; ++id) {
                StorageNetwork.Deal memory d = net.dealOf(id);
                uint256 seats;
                for (uint256 i; i < d.replicas; ++i) {
                    if (net.seatOf(id, i).operator == o) ++seats;
                }
                assertLe(seats, 1, "two seats on one deal");
                if (d.closed) assertEq(seats, 0, "a seat on a closed deal");
                promised += seats * d.penalty;
            }
            assertEq(promised, net.committed(o));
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
