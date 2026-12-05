// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {console2} from "forge-std/console2.sol";
import {PauseBase} from "./helpers/PauseBase.sol";
import {Treasury} from "../src/Treasury.sol";

/// @notice Funding review lane C (pot actors and attacks). Temporary: copied to docs/v3-review/funding-review-2026-12-05/C/
/// as evidence, then deleted from contracts/. Logs are the numbers quoted in NOTES.md.
contract FundingReviewC is PauseBase {
    address internal payee = makeAddr("payee");

    /// @dev A 5% task (the most one task may ask), max dollars far above the cut so the share decides the size.
    function _announce5() internal returns (uint64 serial) {
        vm.prank(founder);
        serial = t.announceTask(keccak256("task-review-c"), payee, 1e18, 500);
    }

    /// C1. The holders' pause stops `draw` and `announceTask` only. A task announced before the pause still gets taken and
    /// paid while the pause is on: nothing in `takeTask` or `acceptTask` reads the gate.
    function test_C1_pausedProjectStillPaysAnAnnouncedTask() public {
        _aliceBacks(250_000e6);
        uint256 potStart = t.pot();
        uint64 serial = _announce5();
        _parkToLine(alice); // the line is reached now; the pause starts one day later
        _wait(2 days);
        assertTrue(pause.paused(), "the pause is on");
        vm.prank(founder);
        vm.expectRevert(Treasury.Paused.selector);
        t.draw(dave, 1);
        vm.expectRevert(Treasury.Paused.selector);
        vm.prank(founder);
        t.announceTask(keccak256("second task while paused"), payee, 1e18, 100);
        _wait(15 days); // 17 days after the announcement: past the 16.5-day notice, inside the take window
        vm.prank(payee);
        uint256 set = t.takeTask(serial, 0);
        vm.prank(founder);
        t.acceptTask(serial, set);
        console2.log("C1 pot at start (dollars)", potStart / 1e6);
        console2.log("C1 set aside and paid while paused (dollars)", set / 1e6);
        console2.log("C1 paid to payee (dollars)", usd.balanceOf(payee) / 1e6);
        console2.log("C1 still paused after the payment", pause.paused() ? 1 : 0);
        assertTrue(pause.paused(), "still paused");
        assertEq(usd.balanceOf(payee), set, "the payee was paid while the pause was on");
    }

    /// C2a. A joiner who backs while a task is set aside and stays until the task is paid in full.
    function test_C2a_joinerDuringSetAsideTask() public {
        _aliceBacks(250_000e6);
        uint64 serial = _announce5();
        _wait(17 days);
        vm.prank(payee);
        uint256 set = t.takeTask(serial, 0);
        uint256 nBob = _join(bob, 100_000e6);
        vm.prank(founder);
        t.acceptTask(serial, set);
        uint256 cashBob = _leave(bob, nBob);
        console2.log("C2a set aside (dollars)", set / 1e6);
        console2.log("C2a bob Shares (1e18 units)", nBob / 1e18);
        console2.log("C2a bob cash after payout (dollars)", cashBob / 1e6);
        console2.log("C2a bob net (dollars)", (int256(cashBob) - 100_000e6) / 1e6);
    }

    /// C2b. The same joiner, after the task was paid: the price has no set-aside money in it.
    function test_C2b_joinerAfterPayout() public {
        _aliceBacks(250_000e6);
        uint64 serial = _announce5();
        _wait(17 days);
        vm.prank(payee);
        uint256 set = t.takeTask(serial, 0);
        vm.prank(founder);
        t.acceptTask(serial, set);
        uint256 nBob = _join(bob, 100_000e6);
        uint256 cashBob = _leave(bob, nBob);
        console2.log("C2b bob Shares (1e18 units)", nBob / 1e18);
        console2.log("C2b bob cash (dollars)", cashBob / 1e6);
        console2.log("C2b bob net (dollars)", (int256(cashBob) - 100_000e6) / 1e6);
    }

    /// C3. The promise: taking out works in every state. Quiet (door shut), wound down by the runner, paused.
    function test_C3_leaveWorksWhenQuietPausedAndWoundDown() public {
        _aliceBacks(250_000e6);
        uint256 n = shares.balanceOf(alice);
        // paused
        _parkToLine(alice);
        _wait(2 days);
        assertTrue(pause.paused());
        vm.prank(alice);
        uint256 cashPaused = t.leave(n / 10, 0, alice);
        assertGt(cashPaused, 0, "takes out while paused");
        // quiet: two time units without a check-in
        _warp(3 * UNIT);
        assertFalse(t.doorOpenNow(), "door shut");
        vm.prank(alice);
        uint256 cashQuiet = t.leave(n / 10, 0, alice);
        assertGt(cashQuiet, 0, "takes out while quiet");
        // wound down by choice (a single runner)
        vm.prank(founder);
        t.windDown();
        vm.prank(alice);
        uint256 cashDown = t.leave(n / 10, 0, alice);
        assertGt(cashDown, 0, "takes out after wind-down");
        console2.log("C3 cash paused, quiet, wound down (dollars)", cashPaused / 1e6, cashQuiet / 1e6);
        console2.log("C3 cash after wind-down (dollars)", cashDown / 1e6);
    }

    /// C4. Quiet (door shut, no wind-down yet): the allowance stops accruing, but the box already filled can still be drawn by
    /// the runner, and nobody else's exit gets it. Quiet lasts from 2 to 26 time units (168 days on a real network).
    function test_C4_runnerCanStillDrawTheBoxWhenQuiet() public {
        _aliceBacks(250_000e6);
        _wait(6 days);
        uint256 boxBefore = t.box();
        _warp(3 * UNIT); // quiet: no check-in for three time units
        assertFalse(t.doorOpenNow(), "door shut");
        uint256 boxQuiet = t.boxCap() >= 0 ? t.box() : 0;
        vm.prank(founder);
        t.draw(payee, boxBefore);
        console2.log("C4 box before quiet (dollars)", boxBefore / 1e6);
        console2.log("C4 box read while quiet (dollars)", boxQuiet / 1e6);
        assertEq(usd.balanceOf(payee), boxBefore, "the runner drew the box while quiet");
    }

    /// C5. Taking out while a task is set aside: the leaver is paid on the pot, and the set-aside money is written down to an
    /// exit note that is worth nothing if the task is then paid in full.
    function test_C5_leaveWhileSetAsideThenPaidInFull() public {
        _aliceBacks(250_000e6);
        uint64 serial = _announce5();
        _wait(17 days);
        vm.prank(payee);
        uint256 set = t.takeTask(serial, 0);
        uint256 n = shares.balanceOf(alice);
        vm.prank(alice);
        uint256 got = t.leave(n, 0, alice);
        uint256 notesAfterLeave = t.notesOwed();
        vm.prank(founder);
        t.acceptTask(serial, set);
        console2.log("C5 set aside (dollars)", set / 1e6);
        console2.log("C5 alice cash on leaving while set aside (dollars)", got / 1e6);
        console2.log("C5 exit notes owed after the leave (dollars)", notesAfterLeave / 1e6);
        console2.log("C5 exit notes owed after the task was paid in full (dollars)", t.notesOwed() / 1e6);
        assertGt(got, 0);
    }
}
