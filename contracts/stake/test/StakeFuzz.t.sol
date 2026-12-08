// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {StakeBase} from "./helpers/StakeBase.sol";

/// @notice Random amounts through the two places that split numbers: a slash across live and waiting stake, and a pay-out
/// across the harmed, the prover and the reserve.
contract StakeFuzzTest is StakeBase {
    function testFuzz_slashSplitsLiveFirstThenWaiting(uint256 staked, uint256 askedBack, uint256 amount) public {
        staked = bound(staked, MIN, 30_000e18);
        _stake(op1, staked);
        askedBack = bound(askedBack, 0, staked);
        if (askedBack != 0 && askedBack != staked && staked - askedBack < MIN) askedBack = staked; // keep it legal
        if (askedBack != 0) _unstake(op1, askedBack);
        (uint256 active0, uint256 leaving0,) = stk.operatorOf(op1);
        amount = bound(amount, 0, staked * 2);

        (uint256 taken,) = _slash(op1, amount, 0);

        uint256 fromActive = amount < active0 ? amount : active0;
        uint256 fromLeaving = amount - fromActive < leaving0 ? amount - fromActive : leaving0;
        assertEq(taken, fromActive + fromLeaving);
        (uint256 active1, uint256 leaving1,) = stk.operatorOf(op1);
        uint256 activeLeft = active0 - fromActive;
        if (activeLeft != 0 && activeLeft < MIN) {
            assertEq(active1, 0, "ejected below the minimum");
            assertEq(leaving1, leaving0 - fromLeaving + activeLeft);
        } else {
            assertEq(active1, activeLeft);
            assertEq(leaving1, leaving0 - fromLeaving);
        }
        assertEq(shares.balanceOf(address(pay)), taken);
        _assertStakeConserved();
    }

    function testFuzz_payOutSplitsHarmedThenProverThenReserve(uint256 first, uint256 second, uint256 owed) public {
        _stake(op1, 30_000e18);
        first = bound(first, 1e18, 15_000e18);
        second = bound(second, 1e18, 15_000e18);
        owed = bound(owed, 0, 40_000e6);
        (, uint256 a) = _slash(op1, first, 0);
        pay.payOut(a); // a reserve to start from
        uint256 reserve0 = pay.reserve();
        (, uint256 b) = _slash(op1, second, owed);

        (uint256 quoted,,) = t.quoteTakeOut(address(pay), second);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(b);

        assertEq(cash, quoted, "exactly an ordinary take-out");
        uint256 available = reserve0 + cash;
        uint256 expectHarmed = owed < available ? owed : available;
        uint256 cut = cash * PROVER_BPS / 10_000;
        uint256 expectProver = cut < available - expectHarmed ? cut : available - expectHarmed;
        assertEq(toHarmed, expectHarmed);
        assertEq(toProver, expectProver);
        assertEq(pay.reserve(), available - toHarmed - toProver);
        (uint256 aliceCash,,) = t.quoteTakeOut(alice, 40_000e18);
        // the pot rounds each take-out down by under one unit, toward those who stay: at most dust, never a loss
        assertGe(aliceCash, 40_000e6, "nobody else's slice fell");
        assertLe(aliceCash, 40_000e6 + 2, "nobody else's slice grew by more than rounding");
    }
}
