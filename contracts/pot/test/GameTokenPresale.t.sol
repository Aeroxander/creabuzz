// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "oz5/token/ERC20/ERC20.sol";
import {GameToken} from "../src/GameToken.sol";
import {GameTokenPresale} from "../src/GameTokenPresale.sol";

contract MockCreate is ERC20 {
    constructor(address holder, uint256 supply) ERC20("CREATE", "CREATE") {
        _mint(holder, supply);
    }
}

contract SixDecimalCoin is ERC20 {
    constructor(address holder, uint256 supply) ERC20("USD Coin", "USDC") {
        _mint(holder, supply);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }
}

contract GameTokenPresaleTest is Test {
    address internal owner = address(0xA11CE);
    address internal creator = address(0xC0FFEE);
    address internal treasury = address(0x7EA5);
    address internal alice = address(0xB0B);
    address internal bob = address(0xCAFE);
    address internal stranger = address(0xBAD);

    GameToken internal token;
    MockCreate internal create;
    GameTokenPresale internal presale;

    uint256 internal constant SUPPLY = 100_000e18;
    uint256 internal constant CAP = 1000e18;
    uint256 internal constant PRICE = 0.01e18; // 0.01 CREATE per whole $GAME

    function setUp() public {
        token = new GameToken("Orb Collect", "ORB", owner, SUPPLY);
        create = new MockCreate(owner, 1_000_000e18);
        presale = new GameTokenPresale(token, create, owner, treasury, CAP, PRICE);
        vm.startPrank(owner);
        token.approve(address(presale), CAP);
        presale.fund();
        create.transfer(alice, 100e18);
        create.transfer(bob, 100e18);
        vm.stopPrank();
        vm.startPrank(alice);
        create.approve(address(presale), type(uint256).max);
        vm.stopPrank();
        vm.startPrank(bob);
        create.approve(address(presale), type(uint256).max);
        vm.stopPrank();
    }

    function testBuyDeliversTokensImmediatelyAtTheCustomPrice() public {
        uint256 cost = presale.quote(100e18);
        assertEq(cost, 1e18); // 100 $GAME at 0.01 CREATE each
        uint256 before = create.balanceOf(alice);
        vm.prank(alice);
        presale.buy(100e18);
        assertEq(token.balanceOf(alice), 100e18);
        assertEq(create.balanceOf(alice), before - 1e18);
        assertEq(create.balanceOf(treasury), 1e18);
        assertEq(presale.sold(), 100e18);
        assertEq(token.balanceOf(address(presale)), CAP - 100e18);
        assertFalse(presale.closed());
    }

    function testPriceIsCustomAndCanChangeWhileOpen() public {
        vm.prank(owner);
        presale.setPrice(0.02e18);
        assertEq(presale.price(), 0.02e18);
        uint256 before = create.balanceOf(alice);
        vm.prank(alice);
        presale.buy(100e18);
        assertEq(create.balanceOf(alice), before - 2e18);
        // Alice's earlier purchase at 0.01 is unchanged; Bob pays the new 0.02.
        vm.startPrank(bob);
        presale.buy(50e18);
        vm.stopPrank();
        assertEq(create.balanceOf(treasury), 3e18);
        assertEq(token.balanceOf(bob), 50e18);
    }

    function testOnlyOwnerCanChangePriceOrClose() public {
        vm.prank(stranger);
        vm.expectRevert();
        presale.setPrice(0.02e18);
        vm.prank(stranger);
        vm.expectRevert();
        presale.close();
        vm.prank(stranger);
        vm.expectRevert();
        presale.fund();
        vm.prank(alice);
        vm.expectRevert();
        presale.sweepUnsoldTokens(alice);
    }

    function testZeroPriceIsRefused() public {
        vm.prank(owner);
        vm.expectRevert(GameTokenPresale.BadPrice.selector);
        presale.setPrice(0);
    }

    function testSoldOutClosesAndRefusesMore() public {
        vm.prank(alice);
        presale.buy(CAP);
        assertTrue(presale.closed());
        assertEq(presale.sold(), CAP);
        assertEq(token.balanceOf(alice), CAP);
        vm.prank(bob);
        vm.expectRevert(GameTokenPresale.NotOpen.selector);
        presale.buy(1e18);
    }

    function testBuyingPastCapReverts() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GameTokenPresale.SoldOut.selector, CAP));
        presale.buy(CAP + 1);
        vm.prank(alice);
        presale.buy(CAP - 1e18);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(GameTokenPresale.SoldOut.selector, 1e18));
        presale.buy(2e18);
    }

    function testOwnerCanCloseEarlyAndSweepOnlyUnsoldTokens() public {
        vm.prank(alice);
        presale.buy(100e18);
        vm.prank(owner);
        presale.close();
        assertTrue(presale.closed());
        vm.prank(bob);
        vm.expectRevert(GameTokenPresale.NotOpen.selector);
        presale.buy(1e18);
        vm.prank(owner);
        presale.sweepUnsoldTokens(creator);
        assertEq(token.balanceOf(creator), CAP - 100e18);
        assertEq(token.balanceOf(address(presale)), 0);
        // Buying still refused after a sweep.
        vm.prank(bob);
        vm.expectRevert(GameTokenPresale.NotOpen.selector);
        presale.buy(1e18);
    }

    function testSweepRequiresClosed() public {
        vm.prank(owner);
        vm.expectRevert(GameTokenPresale.NotClosed.selector);
        presale.sweepUnsoldTokens(owner);
    }

    function testCanFundAfterDeployment() public {
        GameToken fresh = new GameToken("Fresh", "FRESH", owner, 10_000e18);
        GameTokenPresale p = new GameTokenPresale(fresh, create, owner, treasury, 500e18, PRICE);
        vm.startPrank(owner);
        fresh.approve(address(p), 500e18);
        p.fund();
        vm.stopPrank();
        vm.startPrank(alice);
        create.approve(address(p), type(uint256).max);
        vm.stopPrank();
        vm.prank(alice);
        p.buy(10e18);
        assertEq(fresh.balanceOf(alice), 10e18);
    }

    function testSixDecimalCurrencyUsesWholeTokenPrice() public {
        SixDecimalCoin usdc = new SixDecimalCoin(owner, 1_000_000e6);
        GameTokenPresale p = new GameTokenPresale(token, usdc, owner, treasury, 100e18, 1e6); // 1 USDC per whole token
        vm.startPrank(owner);
        token.approve(address(p), 100e18);
        p.fund();
        usdc.transfer(alice, 100e6);
        vm.stopPrank();
        vm.startPrank(alice);
        usdc.approve(address(p), type(uint256).max);
        p.buy(10e18);
        vm.stopPrank();
        assertEq(usdc.balanceOf(alice), 90e6);
        assertEq(usdc.balanceOf(treasury), 10e6);
        assertEq(token.balanceOf(alice), 10e18);
    }

    function testDustIsNeverFree() public {
        uint256 cost = presale.quote(1);
        assertEq(cost, 1); // ceil(1 * 0.01e18 / 1e18) = 1 wei currency
        vm.prank(alice);
        presale.buy(1);
        assertEq(create.balanceOf(treasury), 1);
        assertEq(token.balanceOf(alice), 1);
    }

    function testZeroAmountIsRefused() public {
        vm.prank(alice);
        vm.expectRevert(GameTokenPresale.BadAmount.selector);
        presale.buy(0);
    }

    function testFuzzCostAlwaysCoversWholeTokens(uint256 amount) public {
        amount = bound(amount, 1, CAP);
        uint256 cost = presale.quote(amount);
        // cost * 1e18 >= amount * price, and never by a whole token unit more than needed.
        assertGe(cost * 1e18, amount * PRICE);
        assertLt(cost * 1e18, amount * PRICE + 1e18);
    }
}
