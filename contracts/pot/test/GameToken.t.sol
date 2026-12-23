// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Test} from "forge-std/Test.sol";
import {GameToken} from "../src/GameToken.sol";

contract GameTokenTest is Test {
    address internal holder = address(0xA11CE);
    address internal other = address(0xB0B);
    uint256 internal constant SUPPLY = 1_000_000_000e18;

    function setUp() public {
        // placeholder so the suite has a clean test instance
    }

    function _token() internal returns (GameToken token) {
        token = new GameToken("Orb Collect", "ORB", holder, SUPPLY);
    }

    function testTheWholeSupplyIsMintedOnceToTheHolder() public {
        GameToken token = _token();
        assertEq(token.name(), "Orb Collect");
        assertEq(token.symbol(), "ORB");
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), SUPPLY);
        assertEq(token.balanceOf(holder), SUPPLY);
        assertEq(token.balanceOf(other), 0);
    }

    function testTransfersAndAllowancesWork() public {
        GameToken token = _token();
        vm.prank(holder);
        assertTrue(token.transfer(other, 120e18));
        assertEq(token.balanceOf(other), 120e18);
        assertEq(token.balanceOf(holder), SUPPLY - 120e18);

        vm.prank(other);
        token.approve(holder, 20e18);
        vm.prank(holder);
        token.transferFrom(other, address(0xCAFE), 20e18);
        assertEq(token.balanceOf(address(0xCAFE)), 20e18);
        assertEq(token.balanceOf(other), 100e18);
    }

    function testTheHolderCannotBeZeroOrSupplyEmpty() public {
        vm.expectRevert(GameToken.BadSetup.selector);
        new GameToken("Orb Collect", "ORB", address(0), SUPPLY);
        vm.expectRevert(GameToken.BadSetup.selector);
        new GameToken("Orb Collect", "ORB", holder, 0);
    }

    function testNoMintAfterDeployment() public {
        GameToken token = _token();
        assertEq(token.totalSupply(), SUPPLY);
        vm.prank(holder);
        // There is no mint function; calling one is not even part of the ABI. A transfer cannot change total supply.
        assertTrue(token.transfer(other, 1e18));
        assertEq(token.totalSupply(), SUPPLY);
    }
}
