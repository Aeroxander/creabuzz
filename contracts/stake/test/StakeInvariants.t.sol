// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {StakeBase} from "./helpers/StakeBase.sol";
import {StakeHandler} from "./helpers/StakeHandler.sol";

/// @notice The rules that hold after any sequence of stakes, asks back, withdrawals, slashes, pay-outs and waits, with four
/// operators on Creaton's real pot (one dollar a Share; Alice holds Shares and never stakes).
contract StakeInvariantsTest is StakeBase {
    StakeHandler internal h;
    address internal op3 = makeAddr("op3");
    address internal op4 = makeAddr("op4");
    uint256 internal constant ALICE_SHARES = 40_000e18;

    function setUp() public override {
        super.setUp();
        t.forceShares(op3, 5000e18); // little: often below what it takes to stake twice
        t.forceShares(op4, 15_000e18);
        _force(120_000e6, 120_000e6, 0, 0, 0); // still one dollar a Share
        address[] memory ops = new address[](4);
        (ops[0], ops[1], ops[2], ops[3]) = (op1, op2, op3, op4);
        h = new StakeHandler(stk, slasher, ops);
        targetContract(address(h));
    }

    /// @notice A step broke a rule it checks itself (see `StakeHandler`).
    function invariant_noStepBrokeARule() public view {
        assertEq(h.violation(), "");
    }

    /// @notice The stake contract holds exactly the live and waiting stake.
    function invariant_stakeHoldsExactlyLiveAndWaiting() public view {
        _assertStakeConserved();
    }

    /// @notice The totals are the sums over operators.
    function invariant_totalsAreTheSumsOverOperators() public view {
        uint256 active;
        uint256 leaving;
        for (uint256 i; i < h.opCount(); i++) {
            (uint256 a, uint256 l,) = stk.operatorOf(h.opAt(i));
            active += a;
            leaving += l;
        }
        assertEq(active, stk.totalActive());
        assertEq(leaving, stk.totalLeaving());
    }

    /// @notice Nobody has weight below the minimum.
    function invariant_noWeightBelowTheMinimum() public view {
        for (uint256 i; i < h.opCount(); i++) {
            uint256 w = stk.weightOf(h.opAt(i));
            assertTrue(w == 0 || w >= MIN, "weight below the minimum");
        }
    }

    /// @notice CREATE is neither made nor lost: what was staked is still staked, was withdrawn, or was slashed; and slashed
    /// CREATE is either waiting at the payout or was taken out.
    function invariant_createIsConserved() public view {
        assertEq(h.ghostStaked(), stk.totalActive() + stk.totalLeaving() + h.ghostWithdrawn() + h.ghostSlashed());
        assertEq(shares.balanceOf(address(pay)), h.ghostSlashed() - h.ghostSlashPaidOut());
    }

    /// @notice The payout never pays out more dollars than it took out of the pot, and the harmed never get more than
    /// they were owed in total.
    function invariant_payoutDollarsAddUp() public view {
        assertEq(usd.balanceOf(address(pay)), h.ghostCashIn() - h.ghostToHarmed() - h.ghostToProver());
        assertLe(h.ghostToHarmed(), h.ghostOwedPaidOutClaims());
    }

    /// @notice Slashing and paying out never moves anyone else's slice: Alice, who never stakes, can always take out what
    /// her Shares were worth at the start. The pot rounds each take-out down by under one unit toward those who stay, so
    /// her slice may grow by that dust (under one unit per pay-out), never by more and never fall.
    function invariant_aHolderWhoNeverStakesIsUntouched() public view {
        (uint256 cash,,) = t.quoteTakeOut(alice, ALICE_SHARES);
        assertGe(cash, 40_000e6, "fell");
        assertLe(cash, 40_000e6 + h.ghostPayOuts(), "grew by more than rounding");
    }
}
