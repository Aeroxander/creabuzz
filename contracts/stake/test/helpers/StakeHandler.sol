// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {CreateStake} from "../../src/CreateStake.sol";
import {SlashPayout} from "../../src/SlashPayout.sol";

/// @notice Drives one network's stake from several operators: stake, ask back, withdraw, slash (live and waiting stake,
/// with and without someone harmed or a prover), pay out, and time passing. Keeps ghost sums of CREATE and dollars so the
/// invariant file can check that nothing is created, lost or paid twice.
contract StakeHandler is Test {
    CreateStake internal stk;
    SlashPayout internal pay;
    IERC20 internal create;
    IERC20 internal usd;
    address internal slasher;
    address[] internal ops;
    address internal user = makeAddr("handler-user");
    address internal prover = makeAddr("handler-prover");

    // CREATE
    uint256 public ghostStaked;
    uint256 public ghostWithdrawn;
    uint256 public ghostSlashed;
    uint256 public ghostSlashPaidOut; // CREATE taken out by pay-outs
    // dollars
    uint256 public ghostCashIn; // take-outs received by the payout
    uint256 public ghostToHarmed;
    uint256 public ghostToProver;
    uint256 public ghostOwedPaidOutClaims; // sum of `owed` over claims paid out with someone harmed
    uint256 public ghostPayOuts; // how many claims were paid out
    // a rule broken inside a step, if any
    string public violation;

    constructor(CreateStake stk_, address slasher_, address[] memory ops_) {
        stk = stk_;
        pay = stk_.payout();
        create = stk_.token();
        usd = pay.dollar();
        slasher = slasher_;
        ops = ops_;
    }

    function _op(uint256 seed) internal view returns (address) {
        return ops[seed % ops.length];
    }

    function stake(uint256 seed, uint256 amount) external {
        address o = _op(seed);
        uint256 bal = create.balanceOf(o);
        (uint256 active,,) = stk.operatorOf(o);
        uint256 lo = active >= stk.minStake() ? 1 : stk.minStake() - active;
        if (bal < lo) return;
        amount = bound(amount, lo, bal);
        vm.startPrank(o);
        create.approve(address(stk), amount);
        stk.stake(amount);
        vm.stopPrank();
        ghostStaked += amount;
    }

    function unstake(uint256 seed, uint256 amount, bool all) external {
        address o = _op(seed);
        (uint256 active,,) = stk.operatorOf(o);
        if (active == 0) return;
        if (all) {
            amount = active;
        } else {
            if (active < 2 * stk.minStake()) return;
            amount = bound(amount, 1, active - stk.minStake());
        }
        vm.prank(o);
        stk.unstake(amount);
    }

    function withdraw(uint256 seed) external {
        address o = _op(seed);
        (, uint256 leaving, uint64 freeAt) = stk.operatorOf(o);
        if (leaving == 0 || block.timestamp < freeAt) return;
        vm.prank(o);
        uint256 got = stk.withdraw(o);
        if (got != leaving) violation = "withdraw paid other than what was waiting";
        ghostWithdrawn += got;
    }

    function slash(uint256 seed, uint256 amount, uint256 owed, bool harmed, bool proved) external {
        address o = _op(seed);
        uint256 before = stk.slashableOf(o);
        amount = bound(amount, 0, before + 1000e18);
        owed = bound(owed, 0, 50_000e6);
        vm.prank(slasher);
        (uint256 taken,) = stk.slash(o, amount, harmed ? user : address(0), owed, proved ? prover : address(0));
        uint256 expect = amount < before ? amount : before;
        if (taken != expect) violation = "a slash took other than min(amount, slashable)";
        if (stk.slashableOf(o) != before - taken) violation = "a slash moved more than it took";
        ghostSlashed += taken;
    }

    function payOut(uint256 idSeed) external {
        uint256 n = pay.claimCount();
        if (n == 0) return;
        uint256 id = bound(idSeed, 1, n);
        SlashPayout.Claim memory c = pay.claimOf(id);
        if (c.paid) return;
        uint256 reserveBefore = pay.reserve();
        (uint256 cash, uint256 toHarmed, uint256 toProver) = pay.payOut(id);
        if (toHarmed > c.owed) violation = "the harmed were paid more than they were owed";
        if (c.harmed == address(0) && toHarmed != 0) violation = "nobody harmed, yet someone was paid as harmed";
        if (toProver > cash * pay.proverBps() / 10_000) violation = "the prover was paid more than their part";
        if (pay.reserve() != reserveBefore + cash - toHarmed - toProver) violation = "the reserve does not add up";
        ghostSlashPaidOut += c.amount;
        ghostPayOuts += 1;
        ghostCashIn += cash;
        ghostToHarmed += toHarmed;
        ghostToProver += toProver;
        if (c.harmed != address(0)) ghostOwedPaidOutClaims += c.owed;
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 30 days));
    }

    function opCount() external view returns (uint256) {
        return ops.length;
    }

    function opAt(uint256 i) external view returns (address) {
        return ops[i];
    }
}
