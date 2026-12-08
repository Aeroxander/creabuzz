// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {StakeBase} from "./helpers/StakeBase.sol";
import {CreateStake} from "../src/CreateStake.sol";
import {SlashPayout} from "../src/SlashPayout.sol";
import {IPotTreasury} from "../src/Interfaces.sol";

/// @notice Staking, asking back, the wait, and slashing, against Creaton's real pot Shares.
contract CreateStakeTest is StakeBase {
    // ---- setup

    function test_setup_stakesThePotsBackerSharesNotItsTeamShares() public view {
        assertEq(address(stk.token()), address(shares));
        assertTrue(address(stk.token()) != address(team));
        assertEq(stk.slasher(), slasher);
        assertEq(stk.wait(), WAIT);
        assertEq(stk.minStake(), MIN);
        assertEq(pay.stake(), address(stk), "the payout answers to the stake that made it");
        assertEq(address(pay.treasury()), address(t));
        assertEq(address(pay.create()), address(shares));
        assertEq(address(pay.dollar()), address(usd));
        assertEq(pay.proverBps(), PROVER_BPS);
    }

    function test_setup_refusesBadSettings() public {
        IPotTreasury tr = IPotTreasury(address(t));
        vm.expectRevert(CreateStake.BadSetup.selector);
        new CreateStake(IPotTreasury(address(0)), slasher, WAIT, MIN, PROVER_BPS, true);
        vm.expectRevert(CreateStake.BadSetup.selector);
        new CreateStake(tr, address(0), WAIT, MIN, PROVER_BPS, true);
        vm.expectRevert(CreateStake.BadSetup.selector);
        new CreateStake(tr, slasher, 0, MIN, PROVER_BPS, true);
        vm.expectRevert(CreateStake.BadSetup.selector);
        new CreateStake(tr, slasher, 365 days + 1, MIN, PROVER_BPS, true);
        vm.expectRevert(CreateStake.BadSetup.selector);
        new CreateStake(tr, slasher, WAIT, 0, PROVER_BPS, true);
        vm.expectRevert(SlashPayout.BadSetup.selector);
        new CreateStake(tr, slasher, WAIT, MIN, 5001, true);
        new CreateStake(tr, slasher, 365 days, MIN, 5000, true); // the limits themselves are fine
    }

    // ---- stake

    function test_stake_givesWeightAndHoldsTheShares() public {
        vm.startPrank(op1);
        shares.approve(address(stk), 5000e18);
        vm.expectEmit(address(stk));
        emit CreateStake.Staked(op1, 5000e18, 5000e18);
        stk.stake(5000e18);
        vm.stopPrank();
        assertEq(stk.weightOf(op1), 5000e18);
        assertEq(stk.slashableOf(op1), 5000e18);
        assertEq(stk.totalActive(), 5000e18);
        assertEq(shares.balanceOf(op1), 25_000e18);
        _stake(op1, 1e18); // a top-up of any size once above the minimum
        assertEq(stk.weightOf(op1), 5001e18);
        _assertStakeConserved();
    }

    function test_stake_refusesZeroAndBelowTheMinimum() public {
        vm.prank(op1);
        vm.expectRevert(CreateStake.BadAmount.selector);
        stk.stake(0);
        vm.startPrank(op1);
        shares.approve(address(stk), MIN - 1);
        vm.expectRevert(abi.encodeWithSelector(CreateStake.BelowMinStake.selector, MIN, MIN - 1));
        stk.stake(MIN - 1);
        vm.stopPrank();
        _stake(op1, MIN); // exactly the minimum is enough
        assertEq(stk.weightOf(op1), MIN);
    }

    // ---- asking back and the wait

    function test_unstake_dropsWeightAtOnceButStaysSlashableThroughTheWait() public {
        _stake(op1, 5000e18);
        uint64 freeAt = uint64(block.timestamp) + WAIT;
        vm.expectEmit(address(stk));
        emit CreateStake.Unstaking(op1, 2000e18, 3000e18, 2000e18, freeAt);
        _unstake(op1, 2000e18);
        assertEq(stk.weightOf(op1), 3000e18);
        assertEq(stk.slashableOf(op1), 5000e18);
        assertEq(stk.totalActive(), 3000e18);
        assertEq(stk.totalLeaving(), 2000e18);
        (uint256 active, uint256 leaving, uint64 at) = stk.operatorOf(op1);
        assertEq(active, 3000e18);
        assertEq(leaving, 2000e18);
        assertEq(at, freeAt);
        _assertStakeConserved();
    }

    function test_unstake_mustLeaveNoneOrAtLeastTheMinimum() public {
        _stake(op1, 1500e18);
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(CreateStake.BelowMinStake.selector, MIN, 500e18));
        stk.unstake(1000e18);
        vm.prank(op1);
        vm.expectRevert(CreateStake.BadAmount.selector);
        stk.unstake(1501e18);
        vm.prank(op1);
        vm.expectRevert(CreateStake.BadAmount.selector);
        stk.unstake(0);
        _unstake(op1, 500e18); // 1,000 stays: the minimum
        _unstake(op1, 1000e18); // all of it
        assertEq(stk.weightOf(op1), 0);
    }

    function test_withdraw_onlyAfterTheWait_andToWhomTheOperatorSays() public {
        _stake(op1, 5000e18);
        _unstake(op1, 5000e18);
        uint64 freeAt = uint64(block.timestamp) + WAIT;
        vm.warp(freeAt - 1);
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(CreateStake.NotFree.selector, freeAt));
        stk.withdraw(op1);
        vm.warp(freeAt);
        vm.prank(op1);
        vm.expectRevert(CreateStake.BadSetup.selector);
        stk.withdraw(address(0));
        vm.expectEmit(address(stk));
        emit CreateStake.Withdrawn(op1, bob, 5000e18);
        vm.prank(op1);
        assertEq(stk.withdraw(bob), 5000e18);
        assertEq(shares.balanceOf(bob), 5000e18);
        assertEq(stk.slashableOf(op1), 0);
        vm.prank(op1);
        vm.expectRevert(CreateStake.NothingLeaving.selector);
        stk.withdraw(op1);
        _assertStakeConserved();
    }

    function test_withdraw_aNewRequestStartsTheWaitAgainForEverything() public {
        _stake(op1, 5000e18);
        _unstake(op1, 1000e18);
        vm.warp(block.timestamp + WAIT - 1 days);
        _unstake(op1, 1000e18);
        uint64 freeAt = uint64(block.timestamp) + WAIT;
        vm.warp(block.timestamp + 1 days); // the first request's wait is over, but the bucket waits on the second
        vm.prank(op1);
        vm.expectRevert(abi.encodeWithSelector(CreateStake.NotFree.selector, freeAt));
        stk.withdraw(op1);
        vm.warp(freeAt);
        vm.prank(op1);
        assertEq(stk.withdraw(op1), 2000e18);
    }

    function test_withdraw_someoneWithNothingWaitingGetsNothing() public {
        vm.prank(stranger);
        vm.expectRevert(CreateStake.NothingLeaving.selector);
        stk.withdraw(stranger);
    }

    // ---- slashing

    function test_slash_onlyTheSlasher() public {
        _stake(op1, 5000e18);
        vm.prank(op1);
        vm.expectRevert(CreateStake.NotSlasher.selector);
        stk.slash(op1, 1000e18, user, 0, prover);
        vm.prank(founder);
        vm.expectRevert(CreateStake.NotSlasher.selector);
        stk.slash(op1, 1000e18, user, 0, prover);
    }

    function test_slash_takesLiveStakeFirstThenTheWait_andSendsItToThePayout() public {
        _stake(op1, 5000e18);
        _unstake(op1, 2000e18); // 3,000 live, 2,000 waiting
        vm.expectEmit(address(stk));
        emit CreateStake.Slashed(op1, 4000e18, 3000e18, 1000e18, 1);
        (uint256 taken, uint256 id) = _slash(op1, 4000e18, 500e6);
        assertEq(taken, 4000e18);
        assertEq(id, 1);
        (uint256 active, uint256 leaving,) = stk.operatorOf(op1);
        assertEq(active, 0);
        assertEq(leaving, 1000e18);
        assertEq(shares.balanceOf(address(pay)), 4000e18);
        SlashPayout.Claim memory c = pay.claimOf(1);
        assertEq(c.operator, op1);
        assertEq(c.amount, 4000e18);
        assertEq(c.harmed, user);
        assertEq(c.owed, 500e6);
        assertEq(c.prover, prover);
        assertFalse(c.paid);
        _assertStakeConserved();
    }

    function test_slash_neverTakesMoreThanTheOperatorHas() public {
        _stake(op1, 5000e18);
        (uint256 taken,) = _slash(op1, 1_000_000e18, 0);
        assertEq(taken, 5000e18);
        assertEq(stk.slashableOf(op1), 0);
        assertEq(stk.totalActive(), 0);
        _assertStakeConserved();
    }

    function test_slash_anOperatorWithNothingHereWritesNothingDown() public {
        (uint256 taken, uint256 id) = _slash(stranger, 1000e18, 100e6);
        assertEq(taken, 0);
        assertEq(id, 0);
        assertEq(pay.claimCount(), 0);
    }

    /// @dev The reason for the wait: an operator who cheats and asks for everything back at once is still caught.
    function test_slash_catchesAnOperatorWhoAskedEverythingBackAfterCheating() public {
        _stake(op1, 5000e18);
        _unstake(op1, 5000e18);
        vm.warp(block.timestamp + WAIT - 1); // the fault is proved one second before they could leave
        (uint256 taken,) = _slash(op1, 5000e18, 0);
        assertEq(taken, 5000e18);
        vm.warp(block.timestamp + 1);
        vm.prank(op1);
        vm.expectRevert(CreateStake.NothingLeaving.selector);
        stk.withdraw(op1);
    }

    function test_slash_belowTheMinimumTheRestLosesItsWeightAndWaits() public {
        _stake(op1, 1500e18);
        uint64 freeAt = uint64(block.timestamp) + WAIT;
        vm.expectEmit(address(stk));
        emit CreateStake.Ejected(op1, 999e18, freeAt);
        _slash(op1, 501e18, 0);
        (uint256 active, uint256 leaving, uint64 at) = stk.operatorOf(op1);
        assertEq(active, 0, "no weight below the minimum");
        assertEq(leaving, 999e18);
        assertEq(at, freeAt);
        assertEq(stk.totalActive(), 0);
        assertEq(stk.totalLeaving(), 999e18);
        (uint256 taken,) = _slash(op1, 999e18, 0); // and it stays slashable
        assertEq(taken, 999e18);
        _assertStakeConserved();
    }

    function test_slash_atTheMinimumTheOperatorKeepsItsWeight() public {
        _stake(op1, 1500e18);
        _slash(op1, 500e18 - 1, 0);
        assertEq(stk.weightOf(op1), MIN + 1);
        _slash(op1, 1, 0);
        assertEq(stk.weightOf(op1), MIN);
    }

    function test_slash_doesNotTouchOtherOperators() public {
        _stake(op1, 5000e18);
        _stake(op2, 7000e18);
        _slash(op1, 5000e18, 0);
        assertEq(stk.weightOf(op2), 7000e18);
        assertEq(stk.totalActive(), 7000e18);
    }
}
