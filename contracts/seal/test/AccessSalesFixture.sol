// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {Launcher} from "pot/Launcher.sol";
import {Parts} from "pot/Parts.sol";
import {Treasury} from "pot/Treasury.sol";
import {ShareToken} from "pot/ShareToken.sol";
import {QuoteToken} from "potTest/mocks/QuoteToken.sol";
import {PlanAccess, ILauncherPlans} from "../src/PlanAccess.sol";
import {AccessSales} from "../src/AccessSales.sol";

/// @dev The lock hash a test publishes for item `n` of `plan`: distinct per item, never zero in practice. Free functions, so
/// the suites that do not inherit the fixture use them too.
function _lock(bytes32 plan, uint32 n) pure returns (bytes32) {
    return keccak256(abi.encode("lock", plan, n));
}

/// @dev The list hash a test publishes for item `n` of `plan`.
function _list(bytes32 plan, uint32 n) pure returns (bytes32) {
    return keccak256(abi.encode("list", plan, n));
}

/// @dev One post of a batch, with a lock and a list hash that are not zero.
function _itemIn(uint64 price, uint8 flags) pure returns (AccessSales.ItemIn memory) {
    return AccessSales.ItemIn({
        price: price, flags: flags, lockHash: keccak256("batch lock"), listHash: keccak256("batch list")
    });
}

/// @notice The world every AccessSales test starts in: the real pot (Launcher, Treasury, Shares) with two plans, the real
/// PlanAccess underneath, and the contract itself deployed with the launch split (Creaton 5%, the operators 0).
abstract contract AccessSalesFixture is Test {
    uint32 internal constant UNIT = 7 days;
    uint64 internal constant MONTH = 30 days;
    uint256 internal constant T0 = 1_700_000_000;
    uint32 internal constant ITEM_BIT = 0x80000000;
    uint8 internal constant FREE = 1;
    uint8 internal constant BACKERS = 2;
    uint8 internal constant NOT_FOR_SALE = 4;

    QuoteToken internal usd;
    Launcher internal launcher;
    PlanAccess internal access;
    AccessSales internal sales;

    address internal admin = makeAddr("admin");
    address internal salesOwner = makeAddr("salesOwner");
    address internal founderA = makeAddr("founderA");
    address internal founderB = makeAddr("founderB");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal dave = makeAddr("dave");

    bytes32 internal planA;
    bytes32 internal planB;
    Treasury internal treasuryA;
    Treasury internal treasuryB;
    ShareToken internal sharesA;

    function setUp() public virtual {
        vm.warp(T0);
        usd = _newDollar();
        launcher = new Launcher(
            admin,
            Launcher.Platform({
                quote: IERC20(address(usd)), platform: makeAddr("platform"), feeBps: 200, unit: UNIT, agentUsd: 25e6
            }),
            new Parts()
        );
        access = new PlanAccess(ILauncherPlans(address(launcher)), MONTH);
        sales = _deploySales(ILauncherPlans(address(launcher)), access, AccessSales.Split(500, 0, 0), _noSinks());
        (planA, treasuryA, sharesA) = _launch(founderA, "plan-a");
        (planB, treasuryB,) = _launch(founderB, "plan-b");
    }

    // ---- helpers

    /// @dev The dollar of the world. A test that needs a dollar with more on it (a permit, say) overrides this and returns a
    /// `QuoteToken` that is one.
    function _newDollar() internal virtual returns (QuoteToken) {
        return new QuoteToken();
    }

    function _noSinks() internal pure returns (AccessSales.Sinks memory) {
        return AccessSales.Sinks(address(0), address(0), address(0));
    }

    function _deploySales(ILauncherPlans l, PlanAccess a, AccessSales.Split memory s, AccessSales.Sinks memory k)
        internal
        returns (AccessSales)
    {
        return new AccessSales(l, a, salesOwner, s, k);
    }

    function _launch(address who, bytes32 id) internal returns (bytes32 key, Treasury t, ShareToken shares) {
        bytes32 h = launcher.settingsHash();
        vm.prank(who);
        (address sh,, address tr,) =
            launcher.launch(id, "Plan", "PLN", Launcher.Terms({ratePpm: 1000, teamPool: 10_000_000e18}), h);
        return (launcher.keyOf(who, id), Treasury(tr), ShareToken(sh));
    }

    function _back(Treasury t, address who, uint256 dollars) internal {
        usd.mint(who, dollars);
        vm.startPrank(who);
        usd.approve(address(t), dollars);
        t.join(dollars, 0, who);
        vm.stopPrank();
    }

    function _takeOut(Treasury t, ShareToken shares, address who) internal {
        uint256 n = shares.balanceOf(who);
        vm.prank(who);
        t.leave(n, 0, who);
    }

    function _id(bytes32 plan, uint32 tail) internal pure returns (bytes memory) {
        return abi.encodePacked(plan, tail);
    }

    function _itemId(bytes32 plan, uint32 n) internal pure returns (bytes memory) {
        return abi.encodePacked(plan, ITEM_BIT | n);
    }

    /// @dev Move to second `target` the way a live plan does: its runner checks in every time unit on the way, so the
    /// pot keeps its door open to new backers.
    function _advanceTo(uint256 target) internal {
        uint256 now_ = block.timestamp; // kept in a variable: the compiler may reuse `block.timestamp` across `vm.warp`
        while (now_ < target) {
            now_ = now_ + UNIT > target ? target : now_ + UNIT;
            vm.warp(now_);
            vm.prank(founderA);
            treasuryA.checkIn(bytes32(0));
            vm.prank(founderB);
            treasuryB.checkIn(bytes32(0));
        }
    }

    function _wait(uint256 periods) internal {
        _advanceTo(block.timestamp + periods * MONTH);
    }

    function _people(address a) internal pure returns (address[] memory u) {
        u = new address[](1);
        u[0] = a;
    }

    function _checkIn(address who) internal {
        access.checkIn(planA, _people(who));
    }

    /// @dev The runner of plan A puts the next item up and returns its number.
    function _publish(uint64 price, uint8 flags) internal returns (uint32 n) {
        n = sales.itemCount(planA);
        vm.prank(founderA);
        assertEq(sales.publishItem(planA, n, price, flags, _lock(planA, n), _list(planA, n)), n);
    }

    function _why(address who, bytes32 plan, uint32 tail) internal view returns (uint8) {
        return sales.why(who, _id(plan, tail));
    }

    function _makePair(bytes32 key, Treasury t, address first, address second) internal returns (address pair) {
        address predicted = launcher.pairAddress(key, first, second);
        vm.prank(first);
        t.handOver(predicted, false);
        vm.prank(second);
        pair = launcher.makePair(key, first);
    }
}
