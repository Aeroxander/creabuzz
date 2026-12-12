// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {OperatorSet} from "../src/OperatorSet.sol";

/// @notice What the launch list of renewal operators costs, measured the way `AccessSalesGas.t.sol` measures `AccessSales`
/// (one cold call as the first action, pinned with 5% headroom, skipped under `--isolate`), and the proof that `pick` and
/// `isOperator` stay far under the 100,000 gas `AccessSales` gives them, with the list full.
contract OperatorSetGasTest is Test {
    uint256 internal constant HEADROOM_PCT = 5;
    /// @dev The cap `AccessSales` puts on each question to the list (`SET_GAS`).
    uint256 internal constant ASK_CAP = 100_000;
    uint64 internal constant DELAY = 14 days;

    OperatorSet internal fresh; // nothing on the list, one change waiting for address 0x1001
    OperatorSet internal full; // thirty-one members and one change waiting (the 32nd)
    address internal owner = makeAddr("owner");
    bool internal isolated;

    function setUp() public {
        GasProbeSet probe = new GasProbeSet();
        uint256 g = gasleft();
        probe.ping();
        isolated = g - gasleft() > 15_000;
        vm.warp(1_700_000_000);
        fresh = new OperatorSet(owner);
        full = new OperatorSet(owner);
        vm.startPrank(owner);
        fresh.queue(_who(1), true);
        for (uint256 i; i < 32; ++i) {
            full.queue(_who(i), true);
        }
        vm.stopPrank();
        vm.warp(block.timestamp + DELAY);
        vm.startPrank(owner);
        for (uint256 i; i < 31; ++i) {
            full.applyChange(_who(i));
        }
        vm.stopPrank();
    }

    function _who(uint256 i) internal pure returns (address) {
        return address(uint160(0x1000 + i));
    }

    function _pin(string memory what, uint256 used, uint256 measured) internal {
        emit log_named_uint(what, used);
        if (isolated) vm.skip(true, "gas pins need the default (non-isolated) mode");
        assertGt(measured, 0, "no number recorded for this pin");
        assertLe(used, measured + measured * HEADROOM_PCT / 100, string.concat("heavier than its pin: ", what));
    }

    function test_gas_queue() public {
        address who = _who(40);
        vm.prank(owner);
        uint256 g = gasleft();
        fresh.queue(who, true);
        _pin("OperatorSet.queue", g - gasleft(), 34_237);
    }

    function test_gas_applyChange_theFirstMember() public {
        address who = _who(1);
        vm.prank(owner);
        uint256 g = gasleft();
        fresh.applyChange(who);
        _pin("OperatorSet.applyChange, the first member", g - gasleft(), 81_060);
    }

    function test_gas_applyChange_theThirtySecondMember() public {
        address who = _who(31);
        vm.prank(owner);
        uint256 g = gasleft();
        full.applyChange(who);
        _pin("OperatorSet.applyChange, the thirty-second member", g - gasleft(), 63_954);
    }

    function test_gas_pick_withThirtyOneMembers() public {
        uint256 g = gasleft();
        address got = full.pick(123_456_789);
        _pin("OperatorSet.pick, 31 members", g - gasleft(), 9910);
        assertTrue(got != address(0));
    }

    function test_gas_isOperator_withThirtyOneMembers() public {
        uint256 g = gasleft();
        bool yes = full.isOperator(_who(30));
        _pin("OperatorSet.isOperator, 31 members", g - gasleft(), 7603);
        assertTrue(yes);
    }

    /// @dev With the list full (32 members), both questions cost a small fraction of the cap `AccessSales` gives them: a
    /// stake-weighted list that is ten times heavier would still fit.
    function test_theCapHasAWideMarginWithAFullList() public {
        vm.prank(owner);
        full.applyChange(_who(31));
        assertEq(full.members().length, 32);
        uint256 g = gasleft();
        full.pick(type(uint256).max);
        uint256 usedPick = g - gasleft();
        g = gasleft();
        full.isOperator(_who(31));
        uint256 usedIs = g - gasleft();
        emit log_named_uint("pick, 32 members (cold)", usedPick);
        emit log_named_uint("isOperator, 32 members (cold)", usedIs);
        assertLt(usedPick, ASK_CAP / 5, "pick uses under a fifth of its cap");
        assertLt(usedIs, ASK_CAP / 5, "isOperator uses under a fifth of its cap");
    }
}

/// @notice Called once in `setUp` to find out whether forge runs every call as a transaction of its own.
contract GasProbeSet {
    event Ping();

    function ping() external {
        emit Ping();
    }
}
