// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Test} from "forge-std/Test.sol";
import {GameItems} from "../src/GameItems.sol";
import {GameToken} from "../src/GameToken.sol";

contract GameItemsTest is Test {
    GameItems internal store;
    address internal owner = address(0xA11CE);
    address payable internal treasury = payable(address(0x7EA5));
    address payable internal creator = payable(address(0xC0FFEE));
    address internal player = address(0xB0B);
    bytes32 internal constant PACKAGE = keccak256("orb-collect-package");
    string internal constant SKU = "star-hat";

    function setUp() public {
        store = new GameItems(owner, treasury, 500); // 5% platform fee
        vm.deal(player, 100 ether);
    }

    function _list(uint256 price, uint256 maxSupply) internal returns (uint256 id) {
        vm.prank(owner);
        id = store.setItem(PACKAGE, SKU, price, maxSupply, creator, "https://items.example/star-hat.json", true);
    }

    function testTokenIdIsBoundToPackageAndSku() public view {
        uint256 id = store.tokenIdFor(PACKAGE, SKU);
        assertEq(id, uint256(keccak256(abi.encode(PACKAGE, SKU))));
        assertTrue(id != store.tokenIdFor(keccak256("other-game"), SKU));
        assertTrue(id != store.tokenIdFor(PACKAGE, "other-sku"));
        // Cross-language pin: the same value is asserted in packages/creaton-core/src/play/game-items.test.mjs.
        bytes32 packageId = 0xe6cbc9e56411656ec6dd9db8dc63b481c11b75d8bd74bef4f4f5ab9786c261dc;
        assertEq(
            store.tokenIdFor(packageId, "star-hat"), 0xe2c4df1ce4b6e93f87368e78851eeff1b02ace7b4cb644f7283fa481386da71c
        );
    }

    function testBuyMintsTheItemAndSplitsTheSale() public {
        uint256 id = _list(1 ether, 10);
        uint256 creatorBefore = creator.balance;

        vm.prank(player);
        store.buy{value: 1 ether}(id, 1);

        assertEq(store.balanceOf(player, id), 1);
        assertEq(store.getItem(id).minted, 1);
        assertEq(treasury.balance, 0.05 ether);
        assertEq(creator.balance - creatorBefore, 0.95 ether);
        assertEq(address(store).balance, 0);
    }

    function testSupplyCapIsEnforced() public {
        uint256 id = _list(0.1 ether, 2);
        vm.startPrank(player);
        store.buy{value: 0.2 ether}(id, 2);
        vm.expectRevert(abi.encodeWithSelector(GameItems.SoldOut.selector, 0));
        store.buy{value: 0.1 ether}(id, 1);
        vm.stopPrank();
    }

    function testZeroSupplyMeansUnlimited() public {
        uint256 id = _list(0.01 ether, 0);
        vm.startPrank(player);
        store.buy{value: 0.01 ether}(id, 1);
        store.buy{value: 0.05 ether}(id, 5);
        vm.stopPrank();
        assertEq(store.balanceOf(player, id), 6);
    }

    function testPaymentMustMatch() public {
        uint256 id = _list(1 ether, 0);
        vm.prank(player);
        vm.expectRevert(abi.encodeWithSelector(GameItems.WrongPayment.selector, 1 ether, 0.5 ether));
        store.buy{value: 0.5 ether}(id, 1);
        vm.prank(player);
        vm.expectRevert(abi.encodeWithSelector(GameItems.WrongPayment.selector, 1 ether, 2 ether));
        store.buy{value: 2 ether}(id, 1);
    }

    function testInactiveItemsCannotBeBought() public {
        uint256 id = _list(1 ether, 0);
        vm.prank(owner);
        store.setItem(PACKAGE, SKU, 1 ether, 0, creator, "", false);
        vm.prank(player);
        vm.expectRevert(GameItems.NotForSale.selector);
        store.buy{value: 1 ether}(id, 1);
    }

    function testBadQuantitiesAreRejected() public {
        uint256 id = _list(0, 0);
        vm.startPrank(player);
        vm.expectRevert(GameItems.BadQuantity.selector);
        store.buy{value: 0}(id, 0);
        vm.expectRevert(GameItems.BadQuantity.selector);
        store.buy{value: 0}(id, 101);
        vm.stopPrank();
    }

    function testOnlyOwnerCanListOrChangeFees() public {
        vm.prank(player);
        vm.expectRevert();
        store.setItem(PACKAGE, SKU, 1 ether, 0, creator, "", true);
        vm.prank(player);
        vm.expectRevert();
        store.setPlatformFeeBps(100);
        vm.prank(player);
        vm.expectRevert();
        store.setTreasury(payable(player));
    }

    function testFeeIsCappedAndCanBeChanged() public {
        vm.prank(owner);
        vm.expectRevert(GameItems.FeeTooHigh.selector);
        store.setPlatformFeeBps(2001);

        vm.prank(owner);
        store.setPlatformFeeBps(0);
        uint256 id = _list(1 ether, 0);
        uint256 creatorBefore = creator.balance;
        vm.prank(player);
        store.buy{value: 1 ether}(id, 1);
        assertEq(treasury.balance, 0);
        assertEq(creator.balance - creatorBefore, 1 ether);
    }

    function testPlatformFeeNeedsATreasury() public {
        GameItems noTreasury = new GameItems(owner, payable(address(0)), 0);
        vm.prank(owner);
        vm.expectRevert(GameItems.ZeroAddress.selector);
        noTreasury.setPlatformFeeBps(1);
        vm.prank(owner);
        noTreasury.setPlatformFeeBps(0);
    }

    function testOwnerCannotLowerSupplyBelowMinted() public {
        uint256 id = _list(1 ether, 10);
        vm.prank(player);
        store.buy{value: 2 ether}(id, 2);
        vm.prank(owner);
        vm.expectRevert(GameItems.BadItem.selector);
        store.setItem(PACKAGE, SKU, 1 ether, 1, creator, "", true);
        vm.prank(owner);
        store.setItem(PACKAGE, SKU, 1 ether, 2, creator, "", true);
    }

    function testItemMetadataIsServedAndERC1155IsSupported() public {
        uint256 id = _list(0.5 ether, 3);
        assertEq(store.uri(id), "https://items.example/star-hat.json");
        assertEq(store.getItem(id).packageId, PACKAGE);
        assertEq(store.getItem(id).sku, SKU);
        assertEq(store.getItem(id).maxSupply, 3);
        assertTrue(store.supportsInterface(0xd9b67a26)); // ERC-1155
        assertTrue(store.supportsInterface(0x01ffc9a7)); // ERC-165
    }

    function testBuyerCanTransferTheItem() public {
        uint256 id = _list(1 ether, 0);
        address other = address(0xCAFE);
        vm.prank(player);
        store.buy{value: 2 ether}(id, 2);
        vm.prank(player);
        store.safeTransferFrom(player, other, id, 1, "");
        assertEq(store.balanceOf(player, id), 1);
        assertEq(store.balanceOf(other, id), 1);
    }

    function testFuzzBuyExactPayment(uint96 price, uint8 quantity) public {
        uint256 p = bound(uint256(price), 0, 100 ether);
        uint256 q = bound(uint256(quantity), 1, 10);
        vm.deal(player, p * q);
        uint256 id = _list(p, 0);
        uint256 creatorBefore = creator.balance;
        vm.prank(player);
        store.buy{value: p * q}(id, q);
        assertEq(store.balanceOf(player, id), q);
        assertEq(creator.balance - creatorBefore + treasury.balance, p * q);
    }

    function _tokenItem(GameToken token, uint256 price, uint256 maxSupply) internal returns (uint256 id) {
        vm.prank(owner);
        id = store.setItemWithToken(PACKAGE, "game-token-hat", price, maxSupply, creator, "", true, address(token));
    }

    function testItemCanBePricedInAGameTokenAndBoughtImmediately() public {
        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        uint256 id = _tokenItem(token, 2e18, 10);
        assertEq(store.getItem(id).paymentToken, address(token));
        assertEq(store.getItem(id).price, 2e18);

        vm.startPrank(player);
        token.approve(address(store), 6e18);
        store.buyWithToken(id, 3);
        vm.stopPrank();

        assertEq(store.balanceOf(player, id), 3);
        assertEq(store.getItem(id).minted, 3);
        assertEq(token.balanceOf(player), 994e18);
        assertEq(token.balanceOf(treasury), 0.3e18); // 5% of 6
        assertEq(token.balanceOf(creator), 5.7e18);
        assertEq(token.balanceOf(address(store)), 0);
    }

    function testNativeAndTokenBuyAreNotInterchangeable() public {
        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        uint256 tokenItem = _tokenItem(token, 2e18, 0);
        uint256 ethItem = _list(1 ether, 0);

        vm.prank(player);
        vm.expectRevert(GameItems.NativeNotAccepted.selector);
        store.buy{value: 2 ether}(tokenItem, 1);

        vm.prank(player);
        vm.expectRevert(GameItems.TokenNotAccepted.selector);
        store.buyWithToken(ethItem, 1);
    }

    function testTokenBuyNeedsApprovalAndRespectsSupply() public {
        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        uint256 id = _tokenItem(token, 2e18, 2);
        vm.prank(player);
        vm.expectRevert();
        store.buyWithToken(id, 1); // no allowance

        vm.startPrank(player);
        token.approve(address(store), type(uint256).max);
        store.buyWithToken(id, 2);
        vm.expectRevert(abi.encodeWithSelector(GameItems.SoldOut.selector, 0));
        store.buyWithToken(id, 1);
        vm.stopPrank();

        vm.prank(player);
        vm.expectRevert(GameItems.BadQuantity.selector);
        store.buyWithToken(id, 0);
    }

    function testOwnerCanSwitchAnItemBetweenNativeAndToken() public {
        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        uint256 id = _list(1 ether, 0);
        vm.prank(player);
        store.buy{value: 1 ether}(id, 1);

        // setItemWithToken may update an existing item; its minted count is preserved and it now takes the token.
        vm.prank(owner);
        store.setItemWithToken(PACKAGE, SKU, 2e18, 0, creator, "", true, address(token));
        assertEq(store.getItem(id).minted, 1);
        assertEq(store.getItem(id).paymentToken, address(token));

        // Switching back with setItem returns it to native ETH.
        vm.prank(owner);
        store.setItem(PACKAGE, SKU, 1 ether, 0, creator, "", true);
        assertEq(store.getItem(id).paymentToken, address(0));
        vm.prank(player);
        store.buy{value: 1 ether}(id, 1);
        assertEq(store.balanceOf(player, id), 2);
    }

    function testSetItemWithTokenRejectsZeroTokenAndNonOwner() public {
        vm.prank(owner);
        vm.expectRevert(GameItems.ZeroAddress.selector);
        store.setItemWithToken(PACKAGE, SKU, 1e18, 0, creator, "", true, address(0));
        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        vm.prank(player);
        vm.expectRevert();
        store.setItemWithToken(PACKAGE, SKU, 1e18, 0, creator, "", true, address(token));
    }
}
