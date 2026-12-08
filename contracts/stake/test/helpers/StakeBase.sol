// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {PotBase} from "potTest/helpers/PotBase.sol";
import {CreateStake} from "../../src/CreateStake.sol";
import {SlashPayout} from "../../src/SlashPayout.sol";
import {IPotTreasury} from "../../src/Interfaces.sol";

/// @notice Creaton's own pot (the real Treasury and Share token from `contracts/pot`, through its test harness) and one
/// network's stake on it, with a payout whose reserve tops up. The pot has no allowance and no Team pool, holds 100,000 dollars paid in, and its 100,000 Shares
/// (1 dollar each) are handed out by each test, so every number is exact. Dollars are in units of 1e-6.
abstract contract StakeBase is PotBase {
    uint64 internal constant WAIT = 21 days;
    uint256 internal constant MIN = 1000e18; // 1,000 CREATE, 1,000 dollars here
    uint16 internal constant PROVER_BPS = 1000; // 10%

    CreateStake internal stk;
    SlashPayout internal pay;

    address internal slasher = makeAddr("slasher");
    address internal op1 = makeAddr("op1");
    address internal op2 = makeAddr("op2");
    address internal user = makeAddr("user"); // whose file was lost
    address internal prover = makeAddr("prover");

    function setUp() public virtual override {
        super.setUp();
        _relaunch(0, 0); // no Team pool, no allowance: the pot moves only by joins, take-outs and tasks
        t.forceShares(alice, 40_000e18);
        t.forceShares(op1, 30_000e18);
        t.forceShares(op2, 30_000e18);
        _force(100_000e6, 100_000e6, 0, 0, 0);
        stk = new CreateStake(IPotTreasury(address(t)), slasher, WAIT, MIN, PROVER_BPS, true);
        pay = stk.payout();
    }

    function _stake(address who, uint256 n) internal {
        vm.startPrank(who);
        shares.approve(address(stk), n);
        stk.stake(n);
        vm.stopPrank();
    }

    function _unstake(address who, uint256 n) internal {
        vm.prank(who);
        stk.unstake(n);
    }

    function _slash(address who, uint256 n, uint256 owed) internal returns (uint256 taken, uint256 id) {
        vm.prank(slasher);
        (taken, id) = stk.slash(who, n, user, owed, prover);
    }

    /// @dev Everything the stake contract holds is live or waiting stake, and nothing more is counted than it holds.
    function _assertStakeConserved() internal view {
        assertEq(shares.balanceOf(address(stk)), stk.totalActive() + stk.totalLeaving(), "stake not conserved");
    }
}
