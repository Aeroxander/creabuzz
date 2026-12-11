// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {CreabuzzPaywall, IERC20} from "../src/CreabuzzPaywall.sol";

contract MockUSDC {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        if (allowance[from][msg.sender] < amount || balanceOf[from] < amount) return false;
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract CreabuzzPaywallTest is Test {
    MockUSDC usdc;
    CreabuzzPaywall paywall;

    address creator = makeAddr("creator");
    address payout = makeAddr("payout");
    address buyer = makeAddr("buyer");
    address fees = makeAddr("fees");
    bytes32 salt = keccak256("post-1");

    function setUp() public {
        usdc = new MockUSDC();
        paywall = new CreabuzzPaywall(IERC20(address(usdc)), fees, 500); // 5%
        usdc.mint(buyer, 100e6);
        vm.prank(buyer);
        usdc.approve(address(paywall), type(uint256).max);
    }

    function _list(uint256 price) internal returns (bytes32 id) {
        vm.prank(creator);
        id = paywall.list(salt, price, payout);
    }

    function test_listAndBuy() public {
        bytes32 id = _list(10e6);
        assertEq(id, paywall.contentIdFor(creator, salt));
        assertFalse(paywall.hasAccess(buyer, id));

        vm.prank(buyer);
        paywall.buy(id, buyer, 10e6);

        assertTrue(paywall.hasAccess(buyer, id));
        assertEq(paywall.accessCount(id), 1);
        assertEq(usdc.balanceOf(payout), 9.5e6);
        assertEq(usdc.balanceOf(fees), 0.5e6);
        assertEq(usdc.balanceOf(buyer), 90e6);
    }

    function test_buyForSomeoneElse() public {
        bytes32 id = _list(1e6);
        address friend = makeAddr("friend");
        vm.prank(buyer);
        paywall.buy(id, friend, 1e6);
        assertTrue(paywall.hasAccess(friend, id));
        assertFalse(paywall.hasAccess(buyer, id));
    }

    function test_creatorHasNoImplicitAccess() public {
        bytes32 id = _list(1e6);
        assertFalse(paywall.hasAccess(creator, id));
        assertEq(paywall.accessCount(id), 0);
    }

    function test_cannotSquatAnotherCreatorsId() public {
        bytes32 id = _list(1e6);
        vm.prank(buyer);
        bytes32 other = paywall.list(salt, 1e6, buyer);
        assertTrue(other != id);
        vm.prank(creator);
        vm.expectRevert(CreabuzzPaywall.AlreadyListed.selector);
        paywall.list(salt, 1e6, payout);
    }

    function test_maxPriceProtectsBuyer() public {
        bytes32 id = _list(1e6);
        vm.prank(creator);
        paywall.setPrice(id, 5e6);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(CreabuzzPaywall.PriceAboveMax.selector, 5e6, 1e6));
        paywall.buy(id, buyer, 1e6);
    }

    function test_cannotBuyTwice() public {
        bytes32 id = _list(1e6);
        vm.startPrank(buyer);
        paywall.buy(id, buyer, 1e6);
        vm.expectRevert(CreabuzzPaywall.AlreadyHasAccess.selector);
        paywall.buy(id, buyer, 1e6);
        vm.stopPrank();
    }

    function test_inactiveBlocksSalesButKeepsAccess() public {
        bytes32 id = _list(1e6);
        vm.prank(buyer);
        paywall.buy(id, buyer, 1e6);
        vm.prank(creator);
        paywall.setActive(id, false);
        assertTrue(paywall.hasAccess(buyer, id));
        address late = makeAddr("late");
        usdc.mint(late, 1e6);
        vm.startPrank(late);
        usdc.approve(address(paywall), 1e6);
        vm.expectRevert(CreabuzzPaywall.NotActive.selector);
        paywall.buy(id, late, 1e6);
        vm.stopPrank();
    }

    function test_onlyCreatorGrants() public {
        bytes32 id = _list(1e6);
        vm.prank(buyer);
        vm.expectRevert(CreabuzzPaywall.NotCreator.selector);
        paywall.grant(id, buyer);
        vm.prank(creator);
        paywall.grant(id, buyer);
        assertTrue(paywall.hasAccess(buyer, id));
        assertEq(paywall.accessCount(id), 1);
    }

    function test_failedTransferReverts() public {
        bytes32 id = _list(1e6);
        address broke = makeAddr("broke");
        vm.prank(broke);
        vm.expectRevert(CreabuzzPaywall.TransferFailed.selector);
        paywall.buy(id, broke, 1e6);
        assertFalse(paywall.hasAccess(broke, id));
    }

    function test_freePostRecordsAccess() public {
        bytes32 id = _list(0);
        vm.prank(buyer);
        paywall.buy(id, buyer, 0);
        assertTrue(paywall.hasAccess(buyer, id));
    }

    function test_feeCap() public {
        vm.expectRevert(CreabuzzPaywall.FeeTooHigh.selector);
        new CreabuzzPaywall(IERC20(address(usdc)), fees, 1_001);
    }

    function test_sealNamespace() public view {
        assertEq(paywall.sealNamespace(), keccak256(abi.encode(block.chainid, address(paywall))));
    }
}
