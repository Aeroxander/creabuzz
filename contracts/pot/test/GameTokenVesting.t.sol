// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {GameToken} from "../src/GameToken.sol";
import {GameTokenVesting} from "../src/GameTokenVesting.sol";

contract GameTokenVestingTest is Test {
    address internal holder = address(0xA11CE);
    address internal beneficiary = address(0xB0B);
    address internal other = address(0xCAFE);
    uint256 internal constant TOTAL = 100_000e18;
    uint256 internal constant START = 1000;
    uint256 internal constant CLIFF = 1100;
    uint256 internal constant DURATION = 400;

    GameToken internal token;
    GameTokenVesting internal vesting;

    function setUp() public {
        vm.warp(900);
        token = new GameToken("Orb Collect", "ORB", holder, 1_000_000e18);
        vesting = new GameTokenVesting(token, beneficiary, START, CLIFF, DURATION, TOTAL);
        vm.startPrank(holder);
        token.approve(address(vesting), TOTAL);
        vesting.fund();
        vm.stopPrank();
    }

    function testScheduleIsZeroBeforeCliffLinearAfterAndCapped() public view {
        assertEq(vesting.vestedAt(0), 0);
        assertEq(vesting.vestedAt(START), 0);
        assertEq(vesting.vestedAt(CLIFF - 1), 0);
        assertEq(vesting.vestedAt(CLIFF), TOTAL / 4); // 100 of 400 seconds vested
        assertEq(vesting.vestedAt(1300), TOTAL * 3 / 4);
        assertEq(vesting.vestedAt(START + DURATION), TOTAL);
        assertEq(vesting.vestedAt(START + DURATION + 10_000), TOTAL);
    }

    function testNothingCanBeReleasedBeforeCliff() public {
        vm.warp(CLIFF - 1);
        assertEq(vesting.releasable(), 0);
        vm.expectRevert(GameTokenVesting.NothingToRelease.selector);
        vesting.release();
    }

    function testAnyoneCanReleaseAndTokensAlwaysGoToTheBeneficiary() public {
        vm.warp(CLIFF);
        uint256 before = token.balanceOf(beneficiary);
        vm.prank(other);
        vesting.release();
        assertEq(token.balanceOf(beneficiary) - before, TOTAL / 4);
        assertEq(vesting.released(), TOTAL / 4);
        assertEq(token.balanceOf(other), 0);
        assertEq(token.balanceOf(address(vesting)), TOTAL * 3 / 4);
    }

    function testRepeatedReleaseOnlyPaysNewlyVestedTokens() public {
        vm.warp(CLIFF);
        vesting.release();
        vm.expectRevert(GameTokenVesting.NothingToRelease.selector);
        vesting.release(); // no time passed
        vm.warp(1300);
        vesting.release();
        assertEq(vesting.released(), TOTAL * 3 / 4);
        vm.warp(START + DURATION + 1);
        vesting.release();
        assertEq(vesting.released(), TOTAL);
        assertEq(token.balanceOf(address(vesting)), 0);
        vm.expectRevert(GameTokenVesting.NothingToRelease.selector);
        vesting.release();
        assertEq(vesting.released(), TOTAL);
    }

    function testFundIsOneTimeAndOnlyPullsTheMissingAllocation() public {
        assertEq(token.balanceOf(address(vesting)), TOTAL);
        vm.prank(other);
        vesting.fund(); // already full; no transfer, no allowance needed
        assertEq(token.balanceOf(address(vesting)), TOTAL);

        GameTokenVesting partialVesting = new GameTokenVesting(token, beneficiary, START, CLIFF, DURATION, 1000e18);
        vm.startPrank(holder);
        token.approve(address(partialVesting), 1000e18);
        partialVesting.fund();
        vm.stopPrank();
        assertEq(token.balanceOf(address(partialVesting)), 1000e18);
    }

    function testBeneficiaryAndScheduleAreFixed() public view {
        assertEq(address(vesting.token()), address(token));
        assertEq(vesting.beneficiary(), beneficiary);
        assertEq(vesting.start(), START);
        assertEq(vesting.cliff(), CLIFF);
        assertEq(vesting.duration(), DURATION);
        assertEq(vesting.total(), TOTAL);
    }

    function testBadSetupIsRefused() public {
        vm.expectRevert(GameTokenVesting.BadSetup.selector);
        new GameTokenVesting(token, address(0), START, CLIFF, DURATION, TOTAL);
        vm.expectRevert(GameTokenVesting.BadSetup.selector);
        new GameTokenVesting(token, beneficiary, START, CLIFF, 0, TOTAL);
        vm.expectRevert(GameTokenVesting.BadSetup.selector);
        new GameTokenVesting(token, beneficiary, START, CLIFF, DURATION, 0);
        vm.expectRevert(GameTokenVesting.BadSetup.selector);
        new GameTokenVesting(token, beneficiary, START, START - 1, DURATION, TOTAL);
        vm.expectRevert(GameTokenVesting.BadSetup.selector);
        new GameTokenVesting(token, beneficiary, START, START + DURATION + 1, DURATION, TOTAL);
        vm.expectRevert(GameTokenVesting.BadSetup.selector);
        new GameTokenVesting(IERC20(address(0)), beneficiary, START, CLIFF, DURATION, TOTAL);
    }

    function testFuzzVestingIsMonotonicAndCapped(uint256 a, uint256 b) public view {
        a = bound(a, 0, START + DURATION + 1000);
        b = bound(b, a, START + DURATION + 1000);
        assertLe(vesting.vestedAt(a), vesting.vestedAt(b));
        assertLe(vesting.vestedAt(b), TOTAL);
    }
}
