// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {StakeBase} from "./helpers/StakeBase.sol";
import {CreateStake} from "../src/CreateStake.sol";
import {IPotTreasury} from "../src/Interfaces.sol";
import {SlashPayout} from "../src/SlashPayout.sol";
import {Treasury} from "pot/Treasury.sol";

/// @notice Paying slashes out through Creaton's real pot: every Share is worth exactly one dollar here, so a slash of
/// N CREATE takes out N dollars.
contract SlashPayoutTest is StakeBase {
    bytes32 internal constant WHAT = keccak256("a task");
    address internal worker = makeAddr("worker");

    function setUp() public override {
        super.setUp();
        _stake(op1, 10_000e18);
    }

    function _payOut(uint256 id) internal returns (uint256 cash, uint256 toHarmed, uint256 toProver) {
        vm.prank(stranger); // anyone
        (cash, toHarmed, toProver) = pay.payOut(id);
    }

    // ---- the order: harmed, prover, reserve

    function test_payOut_paysTheHarmedThenTheProverAndKeepsTheRest() public {
        (, uint256 id) = _slash(op1, 4000e18, 500e6);
        vm.expectEmit(address(pay));
        emit SlashPayout.PaidOut(id, 4000e6, 500e6, 400e6, 3100e6);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = _payOut(id);
        assertEq(cash, 4000e6, "an ordinary take-out at one dollar a Share");
        assertEq(toHarmed, 500e6);
        assertEq(toProver, 400e6, "10% of the take-out");
        assertEq(usd.balanceOf(user), 500e6);
        assertEq(usd.balanceOf(prover), 400e6);
        assertEq(pay.reserve(), 3100e6);
        assertEq(shares.balanceOf(address(pay)), 0, "the slashed CREATE is gone");
        assertTrue(pay.claimOf(id).paid);
    }

    function test_payOut_theReserveTopsUpALaterHarmedWhoseSlashFallsShort() public {
        (, uint256 a) = _slash(op1, 4000e18, 500e6);
        _payOut(a); // reserve 3,100
        (, uint256 b) = _slash(op1, 1000e18, 2000e6);
        (uint256 cash, uint256 toHarmed, uint256 toProver) = _payOut(b);
        assertEq(cash, 1000e6);
        assertEq(toHarmed, 2000e6, "1,000 from the take-out and 1,000 from the reserve");
        assertEq(toProver, 100e6);
        assertEq(pay.reserve(), 2000e6);
    }

    function test_payOut_theHarmedComeBeforeTheProver() public {
        (, uint256 id) = _slash(op1, 1000e18, 5000e6);
        (, uint256 toHarmed, uint256 toProver) = _payOut(id);
        assertEq(toHarmed, 1000e6, "all there is");
        assertEq(toProver, 0, "nothing left for the prover");
        assertEq(pay.reserve(), 0);
    }

    function test_payOut_withNobodyHarmedOrProvingItAllStaysInTheReserve() public {
        vm.prank(slasher);
        (, uint256 id) = stk.slash(op1, 1000e18, address(0), 999e6, address(0));
        (uint256 cash, uint256 toHarmed, uint256 toProver) = _payOut(id);
        assertEq(cash, 1000e6);
        assertEq(toHarmed, 0, "an amount owed to nobody is ignored");
        assertEq(toProver, 0);
        assertEq(pay.reserve(), 1000e6);
    }

    // ---- nobody else's slice moves

    /// @dev Slashed CREATE is taken out, not burned in place: a burn would leave its dollars in the pot and raise every
    /// other holder's slice, paying holders for an operator's failure.
    function test_payOut_leavesEveryOtherHoldersSliceExactlyWhereItWas() public {
        (uint256 aliceBefore,,) = t.quoteTakeOut(alice, 40_000e18);
        (uint256 op2Before,,) = t.quoteTakeOut(op2, 30_000e18);
        (, uint256 id) = _slash(op1, 4000e18, 500e6);
        _payOut(id);
        (uint256 aliceAfter,,) = t.quoteTakeOut(alice, 40_000e18);
        (uint256 op2After,,) = t.quoteTakeOut(op2, 30_000e18);
        assertEq(aliceAfter, aliceBefore);
        assertEq(op2After, op2Before);
        assertEq(t.pot(), 96_000e6, "the pot is smaller by exactly the take-out");
        _assertConserved();
    }

    // ---- once, by anyone, retried when the pot cannot pay

    function test_payOut_onceOnly() public {
        (, uint256 id) = _slash(op1, 1000e18, 0);
        _payOut(id);
        vm.expectRevert(SlashPayout.AlreadyPaid.selector);
        pay.payOut(id);
    }

    function test_payOut_unknownClaims() public {
        vm.expectRevert(SlashPayout.NoSuchClaim.selector);
        pay.payOut(0);
        vm.expectRevert(SlashPayout.NoSuchClaim.selector);
        pay.payOut(1);
        vm.expectRevert(SlashPayout.NoSuchClaim.selector);
        pay.claimOf(1);
    }

    function test_payOut_whenThePotPaysNothingTheClaimStaysOpenAndCanBeRetried() public {
        (, uint256 id) = _slash(op1, 1000e18, 300e6);
        _force(0, 100_000e6, 0, 0, 0); // the pot is empty for now
        vm.expectRevert(Treasury.NothingToPay.selector);
        pay.payOut(id);
        assertFalse(pay.claimOf(id).paid, "still open");
        _force(50_000e6, 100_000e6, 0, 0, 0); // money is back: half a dollar a Share
        (uint256 cash, uint256 toHarmed,) = _payOut(id);
        assertEq(cash, 500e6);
        assertEq(toHarmed, 300e6);
    }

    function test_record_onlyTheStakeThatMadeIt() public {
        vm.prank(slasher);
        vm.expectRevert(SlashPayout.NotStake.selector);
        pay.record(op1, 1, user, 1, prover);
        vm.prank(stranger);
        vm.expectRevert(SlashPayout.NotStake.selector);
        pay.record(op1, 1, user, 1, prover);
    }

    // ---- money set aside for a task: the rest comes back as a note, into the reserve

    function test_payOut_withMoneySetAsideTheNoteComesBackToTheReserve() public {
        vm.prank(founder);
        uint64 serial = t.announceTask(WHAT, worker, 10_000e6, 500); // 5% of the pot
        uint256 at = _book().taskOf(serial).noticeEnd;
        _checkIn();
        uint256 now_ = vm.getBlockTimestamp();
        while (now_ + 10 days < at) {
            now_ += 6 days;
            vm.warp(now_);
            _checkIn();
        }
        vm.warp(at);
        vm.prank(worker);
        t.takeTask(serial, 0);
        assertEq(t.locked(), 5000e6);

        (, uint256 id) = _slash(op1, 4000e18, 0);
        (uint256 cash,,) = _payOut(id);
        assertEq(cash, 3800e6, "paid on the pot without what is set aside");
        uint256 reserveBefore = pay.reserve();

        vm.prank(founder);
        t.acceptTask(serial, 3000e6); // 2,000 of the 5,000 comes back
        uint256 claimed = t.claimNote(serial, address(pay)); // anyone can claim it for the payout
        assertGt(claimed, 0);
        assertEq(pay.reserve(), reserveBefore + claimed);
    }

    // ---- a payout that does not top up (the storage network's): the harmed are paid from this take-out alone

    /// @dev A second stake on the same pot, made not to top up, with op1's CREATE in it.
    function _noTopUp() internal returns (CreateStake noTop, SlashPayout noTopPay) {
        noTop = new CreateStake(IPotTreasury(address(t)), slasher, WAIT, MIN, PROVER_BPS, false);
        noTopPay = noTop.payout();
        vm.startPrank(op1);
        shares.approve(address(noTop), 5000e18);
        noTop.stake(5000e18);
        vm.stopPrank();
    }

    function test_payOut_noTopUp_withNoProverTheHarmedGetAllTheyAreOwedUpToTheTakeOut() public {
        (CreateStake noTop, SlashPayout noTopPay) = _noTopUp();
        assertFalse(noTopPay.topsUp());
        vm.prank(slasher);
        (, uint256 id) = noTop.slash(op1, 1000e18, user, 5000e6, address(0));
        uint256 userBefore = usd.balanceOf(user);
        vm.prank(stranger); // anyone
        (uint256 cash, uint256 toHarmed, uint256 toProver) = noTopPay.payOut(id);
        assertEq(cash, 1000e6, "an ordinary take-out at one dollar a Share");
        assertEq(toHarmed, 1000e6, "min(owed, cash): with no prover, no prover's part is held back");
        assertEq(toProver, 0, "nobody proved it");
        assertEq(usd.balanceOf(user) - userBefore, 1000e6);
        assertEq(noTopPay.reserve(), 0, "nothing left in the reserve");
    }

    function test_payOut_noTopUp_withNoProverWhatIsLeftAfterTheHarmedGoesToTheReserve() public {
        (CreateStake noTop, SlashPayout noTopPay) = _noTopUp();
        vm.prank(slasher);
        (, uint256 id) = noTop.slash(op1, 1000e18, user, 300e6, address(0));
        uint256 userBefore = usd.balanceOf(user);
        vm.prank(stranger); // anyone
        (uint256 cash, uint256 toHarmed, uint256 toProver) = noTopPay.payOut(id);
        assertEq(cash, 1000e6);
        assertEq(toHarmed, 300e6, "all they are owed");
        assertEq(toProver, 0, "nobody proved it");
        assertEq(usd.balanceOf(user) - userBefore, 300e6);
        assertEq(noTopPay.reserve(), 700e6, "the rest is kept for Creaton's pot");
        assertEq(noTopPay.sweepReserve(), 700e6, "a payout that does not top up may send its reserve to the pot");
        assertEq(noTopPay.reserve(), 0);
    }

    function test_sweepReserve_notOnAPayoutThatTopsUp() public {
        assertTrue(pay.topsUp());
        vm.expectRevert(SlashPayout.KeepsReserve.selector);
        pay.sweepReserve();
    }
}
