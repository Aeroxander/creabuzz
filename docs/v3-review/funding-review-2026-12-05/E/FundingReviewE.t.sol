// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {console2} from "forge-std/console2.sol";
import {PotBase} from "./helpers/PotBase.sol";

/// @notice Funding review lane E (temporary, to be deleted from contracts/ after the run; the copy lives in
/// docs/v3-review/funding-review-2026-12-05/E/). Checks the wash-revenue, arrival-window and pre-announcement numbers
/// that wash_revenue.mjs, wash_scale.mjs and arrival_timing.mjs compute with the same integer rules.
contract FundingReviewETest is PotBase {
    function _teamTo(address to, uint256 amount) internal {
        vm.prank(address(vester));
        team.transfer(to, amount);
    }

    /// Founder holds the whole Team pool (claimed), a $5,000 seed backer, and sends $50,000 of their own money as revenue.
    function test_E1_wash_100M_pool_5k_raise() public {
        _relaunch(100_000_000e18, 0);
        _join(alice, 5_000e6);
        _teamTo(founder, 100_000_000e18);
        _revenue(founder, 50_000e6);
        vm.warp(T0 + UNIT);
        t.settle();
        uint256 g = team.balanceOf(founder);
        vm.prank(founder);
        uint256 cash = t.leaveTeam(g, 0, founder);
        console2.log("E1 founder Team cash after wash", cash);
        console2.log("E1 founder net cost of a 50,000 wash (micro-dollars)", 50_000e6 - cash);
        assertLt(50_000e6 - cash, 1_000e6, "under $1,000: the wash costs the founder about 0.5 percent");
    }

    /// Same wash on a 10M pool with a $5,000 seed: the founder's net cost rises to about $2,336.
    function test_E2_wash_10M_pool_5k_raise() public {
        _relaunch(10_000_000e18, 0);
        _join(alice, 5_000e6);
        _teamTo(founder, 10_000_000e18);
        _revenue(founder, 50_000e6);
        vm.warp(T0 + UNIT);
        t.settle();
        uint256 g = team.balanceOf(founder);
        vm.prank(founder);
        uint256 cash = t.leaveTeam(g, 0, founder);
        console2.log("E2 founder net cost of a 50,000 wash (micro-dollars)", 50_000e6 - cash);
    }

    /// A $50,000 seed, a $50,000 outside payment arriving, a $100,000 backer who takes out during the arrival window.
    function test_E3_arrival_window_takeout_loss() public {
        _relaunch(10_000_000e18, 0);
        _join(alice, 50_000e6);
        usd.mint(carol, 50_000e6);
        vm.startPrank(carol);
        usd.approve(address(t), 50_000e6);
        t.addRevenue(50_000e6);
        vm.stopPrank();
        uint256 n = _join(bob, 100_000e6);
        uint256 cash = _leave(bob, n);
        console2.log("E3 backer paid 100,000 and took out at once (micro-dollars)", cash);
        console2.log("E3 loss vs paid (micro-dollars)", 100_000e6 - cash);
        assertLt(cash, 85_000e6, "about 81,500: the arriving money stays for those who stay");
    }

    /// Insider timing: the $100,000 backer joins before a $50,000 outside payment, then takes out after it has arrived.
    function test_E4_pre_announcement_trader_gain() public {
        _relaunch(10_000_000e18, 0);
        _join(alice, 50_000e6);
        uint256 n = _join(bob, 100_000e6);
        _revenue(carol, 50_000e6);
        vm.warp(T0 + UNIT);
        t.settle();
        uint256 cash = _leave(bob, n);
        console2.log("E4 trader paid 100,000, takes out after arrival (micro-dollars)", cash);
        console2.log("E4 trader gain (micro-dollars, may be negative as a sign)", cash > 100_000e6 ? cash - 100_000e6 : 0);
        assertGt(cash, 110_000e6, "about 117,800 once the payment has arrived");
    }
}
