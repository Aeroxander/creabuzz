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
    address internal other = address(0xD00D);
    address internal host = address(0xBEEF);
    uint256 internal attestorKey = 0xA7705701;
    address internal attestor;
    bytes32 internal constant PACKAGE = keccak256("orb-collect-package");
    string internal constant SKU = "star-hat";

    function setUp() public {
        store = new GameItems(owner, treasury, 500); // 5% platform fee
        attestor = vm.addr(attestorKey);
        vm.prank(owner);
        store.setMatchAttestor(attestor);
        vm.deal(player, 100 ether);
    }

    function _attestation(bytes32 matchKey, bytes32 packageId, address host_, uint16 hostShareBps)
        internal
        view
        returns (bytes memory)
    {
        bytes32 domainSeparator = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("CreatonGameItems"),
                keccak256("1"),
                block.chainid,
                address(store)
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256("MatchAttestation(bytes32 matchKey,bytes32 packageId,address host,uint16 hostShareBps)"),
                matchKey,
                packageId,
                host_,
                hostShareBps
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(attestorKey, digest);
        return abi.encodePacked(r, s, v);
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

    function testItemBoughtCarriesThePaymentAssetAndZeroMatchKey() public {
        uint256 id = _list(1 ether, 10);
        vm.expectEmit(true, true, true, true);
        emit GameItems.ItemBought(id, player, 1, 1 ether, creator, 0.05 ether, address(0), bytes32(0), address(0), 0, 0);
        vm.prank(player);
        store.buy{value: 1 ether}(id, 1);

        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        uint256 tokenId = _tokenItem(token, 2e18, 10);
        vm.startPrank(player);
        token.approve(address(store), 2e18);
        vm.expectEmit(true, true, true, true);
        emit GameItems.ItemBought(
            tokenId, player, 1, 2e18, creator, 0.1e18, address(token), bytes32(0), address(0), 0, 0
        );
        store.buyWithToken(tokenId, 1);
        vm.stopPrank();
    }

    function testAttributedPurchasesSplitHostShareAndRequireAttestation() public {
        uint256 id = _list(1 ether, 10);
        bytes32 matchKey = keccak256("match-1");
        bytes memory proof = _attestation(matchKey, PACKAGE, host, 2500);
        uint256 hostBefore = host.balance;
        uint256 creatorBefore = creator.balance;
        // 5% platform fee leaves 0.95; host gets 25% = 0.2375; creator gets 0.7125.
        vm.expectEmit(true, true, true, true);
        emit GameItems.ItemBought(
            id, player, 1, 1 ether, creator, 0.05 ether, address(0), matchKey, host, 2500, 0.2375 ether
        );
        vm.prank(player);
        store.buyForMatch{value: 1 ether}(id, 1, matchKey, host, 2500, proof);
        assertEq(host.balance - hostBefore, 0.2375 ether);
        assertEq(creator.balance - creatorBefore, 0.7125 ether);

        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        uint256 tokenId = _tokenItem(token, 2e18, 10);
        uint256 hostTokenBefore = token.balanceOf(host);
        uint256 creatorTokenBefore = token.balanceOf(creator);
        bytes memory tokenProof = _attestation(matchKey, PACKAGE, host, 2500);
        vm.startPrank(player);
        token.approve(address(store), 2e18);
        vm.expectEmit(true, true, true, true);
        emit GameItems.ItemBought(
            tokenId, player, 1, 2e18, creator, 0.1e18, address(token), matchKey, host, 2500, 0.475e18
        );
        store.buyWithTokenForMatch(tokenId, 1, matchKey, host, 2500, tokenProof);
        vm.stopPrank();
        assertEq(token.balanceOf(host) - hostTokenBefore, 0.475e18);
        assertEq(token.balanceOf(creator) - creatorTokenBefore, 1.425e18);
        assertEq(token.balanceOf(treasury), 0.1e18);
    }

    function testAttributedPurchaseRefusesBadProofZeroKeyAndBadHostShare() public {
        uint256 id = _list(1 ether, 10);
        bytes32 matchKey = keccak256("match-1");
        bytes memory good = _attestation(matchKey, PACKAGE, host, 2500);

        vm.prank(player);
        vm.expectRevert(GameItems.BadMatchKey.selector);
        store.buyForMatch{value: 1 ether}(id, 1, bytes32(0), host, 2500, good);

        vm.prank(player);
        vm.expectRevert(GameItems.BadHostShare.selector);
        store.buyForMatch{value: 1 ether}(id, 1, matchKey, address(0), 2500, good);

        vm.prank(player);
        vm.expectRevert(GameItems.BadHostShare.selector);
        store.buyForMatch{value: 1 ether}(id, 1, matchKey, host, 10_001, good);

        // The proof is for host/2500; changing the host, share or match key must fail.
        vm.prank(player);
        vm.expectRevert();
        store.buyForMatch{value: 1 ether}(id, 1, matchKey, other, 2500, good);
        vm.prank(player);
        vm.expectRevert();
        store.buyForMatch{value: 1 ether}(id, 1, matchKey, host, 2400, good);
        vm.prank(player);
        vm.expectRevert();
        store.buyForMatch{value: 1 ether}(id, 1, keccak256("match-2"), host, 2500, good);
        vm.prank(player);
        vm.expectRevert();
        store.buyForMatch{value: 1 ether}(id, 1, matchKey, host, 2500, hex"1234");
    }

    function testAttestationMustBeSignedByTheCurrentMatchAttestor() public {
        uint256 id = _list(1 ether, 10);
        bytes32 matchKey = keccak256("match-1");
        bytes memory proof = _attestation(matchKey, PACKAGE, host, 2500);
        // Rotate to another attestor: the old proof no longer works.
        address otherAttestor = address(0xA7705702);
        vm.prank(owner);
        store.setMatchAttestor(otherAttestor);
        assertEq(store.matchAttestor(), otherAttestor);
        vm.prank(player);
        vm.expectRevert();
        store.buyForMatch{value: 1 ether}(id, 1, matchKey, host, 2500, proof);
        vm.prank(other);
        vm.expectRevert();
        store.setMatchAttestor(other);
        vm.prank(owner);
        vm.expectRevert(GameItems.BadAttestation.selector);
        store.setMatchAttestor(address(0));
    }

    function testZeroHostShareIsAllowedAndUnattributedBuysDoNotSplit() public {
        uint256 id = _list(1 ether, 10);
        bytes32 matchKey = keccak256("match-0");
        bytes memory proof = _attestation(matchKey, PACKAGE, host, 0);
        uint256 hostBefore = host.balance;
        uint256 creatorBefore = creator.balance;
        vm.prank(player);
        store.buyForMatch{value: 1 ether}(id, 1, matchKey, host, 0, proof);
        assertEq(host.balance, hostBefore);
        assertEq(creator.balance - creatorBefore, 0.95 ether);

        vm.prank(player);
        store.buy{value: 1 ether}(id, 1);
        assertEq(creator.balance - creatorBefore, 1.9 ether);
    }

    function _creatorInputs(bool tokenPriced, address token)
        internal
        pure
        returns (GameItems.ItemInput[] memory inputs)
    {
        inputs = new GameItems.ItemInput[](2);
        inputs[0] = GameItems.ItemInput({
            sku: "team-badge",
            price: 0.02 ether,
            maxSupply: 25,
            uri: "https://items.example/team-badge.json",
            active: true,
            paymentToken: address(0)
        });
        inputs[1] = GameItems.ItemInput({
            sku: "game-pass",
            price: 5e18,
            maxSupply: 0,
            uri: "",
            active: true,
            paymentToken: tokenPriced ? token : address(0)
        });
    }

    function testAttestedCreatorCanRegisterAndUpdateOwnItems() public {
        bytes32 package = keccak256("creator-game");
        address creatorB = address(0xC0FFEE12);
        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        vm.expectEmit(true, true, true, false);
        emit GameItems.CreatorAttested(package, creatorB, owner);
        vm.prank(owner);
        store.attestCreator(package, creatorB);
        assertEq(store.creatorAttestation(package), creatorB);

        GameItems.ItemInput[] memory inputs = _creatorInputs(true, address(token));
        vm.expectEmit(true, true, false, true);
        emit GameItems.ItemsRegistered(package, creatorB, 2);
        vm.prank(creatorB);
        store.registerItems(package, inputs);

        uint256 nativeId = store.tokenIdFor(package, "team-badge");
        uint256 tokenId = store.tokenIdFor(package, "game-pass");
        assertEq(store.getItem(nativeId).creator, creatorB);
        assertEq(store.getItem(nativeId).price, 0.02 ether);
        assertEq(store.getItem(nativeId).maxSupply, 25);
        assertEq(store.getItem(tokenId).paymentToken, address(token));
        assertEq(store.getItem(tokenId).creator, creatorB);

        // The attested creator can update price/cap/uri/active for its own package, and cannot lower cap below minted.
        vm.prank(player);
        token.approve(address(store), 5e18);
        vm.prank(player);
        store.buyWithToken(tokenId, 1);
        GameItems.ItemInput[] memory update = new GameItems.ItemInput[](1);
        update[0] = GameItems.ItemInput({
            sku: "game-pass",
            price: 6e18,
            maxSupply: 1,
            uri: "https://items.example/pass.json",
            active: true,
            paymentToken: address(token)
        });
        vm.prank(creatorB);
        store.registerItems(package, update);
        assertEq(store.getItem(tokenId).minted, 1);
        assertEq(store.getItem(tokenId).price, 6e18);

        GameItems.ItemInput[] memory tooLow = new GameItems.ItemInput[](1);
        tooLow[0] = GameItems.ItemInput({
            sku: "game-pass", price: 6e18, maxSupply: 0, uri: "", active: true, paymentToken: address(token)
        });
        vm.prank(creatorB);
        store.registerItems(package, tooLow); // 0 means unlimited, allowed
        GameItems.ItemInput[] memory lower = new GameItems.ItemInput[](1);
        lower[0] = GameItems.ItemInput({
            sku: "game-pass", price: 6e18, maxSupply: 0, uri: "", active: false, paymentToken: address(token)
        });
        vm.prank(creatorB);
        store.registerItems(package, lower);
        assertFalse(store.getItem(tokenId).active);
    }

    function testOnlyTheAttestedCreatorCanRegisterItsPackage() public {
        bytes32 package = keccak256("creator-game");
        address creatorB = address(0xC0FFEE12);
        GameToken token = new GameToken("Orb Collect", "ORB", player, 1000e18);
        GameItems.ItemInput[] memory inputs = _creatorInputs(true, address(token));

        vm.prank(creatorB);
        vm.expectRevert(GameItems.NotAttested.selector);
        store.registerItems(package, inputs);

        vm.prank(owner);
        store.attestCreator(package, creatorB);
        // Attested for this package only.
        vm.prank(creatorB);
        vm.expectRevert(GameItems.NotAttested.selector);
        store.registerItems(keccak256("other-game"), inputs);
        // Another account cannot use the attestation.
        vm.prank(other);
        vm.expectRevert(GameItems.NotAttested.selector);
        store.registerItems(package, inputs);
        // The platform owner still has the migration path.
        vm.prank(owner);
        store.setItem(package, "owner-made", 0, 0, creator, "", true);
    }

    function testAttestationCanBeReplacedAndRemoved() public {
        bytes32 package = keccak256("creator-game");
        address first = address(0xC0FFEE12);
        address second = address(0xFEED1234);
        vm.startPrank(owner);
        store.attestCreator(package, first);
        store.attestCreator(package, second);
        vm.stopPrank();
        assertEq(store.creatorAttestation(package), second);
        GameItems.ItemInput[] memory inputs = _creatorInputs(false, address(0));
        vm.prank(first);
        vm.expectRevert(GameItems.NotAttested.selector);
        store.registerItems(package, inputs);

        vm.expectEmit(true, true, true, false);
        emit GameItems.CreatorUnattested(package, second, owner);
        vm.prank(owner);
        store.unattestCreator(package);
        assertEq(store.creatorAttestation(package), address(0));
        vm.prank(second);
        vm.expectRevert(GameItems.NotAttested.selector);
        store.registerItems(package, inputs);
        vm.prank(owner);
        vm.expectRevert(GameItems.NotAttested.selector);
        store.unattestCreator(package);
    }

    function testRegistrationBatchIsBoundedAndValidated() public {
        bytes32 package = keccak256("creator-game");
        address creatorB = address(0xC0FFEE12);
        vm.prank(owner);
        store.attestCreator(package, creatorB);

        GameItems.ItemInput[] memory empty = new GameItems.ItemInput[](0);
        vm.prank(creatorB);
        vm.expectRevert(GameItems.BadBatch.selector);
        store.registerItems(package, empty);

        GameItems.ItemInput[] memory tooMany = new GameItems.ItemInput[](51);
        for (uint256 i = 0; i < 51; ++i) {
            tooMany[i] = GameItems.ItemInput({
                sku: "item", price: 1, maxSupply: 0, uri: "", active: true, paymentToken: address(0)
            });
        }
        vm.prank(creatorB);
        vm.expectRevert(GameItems.BadBatch.selector);
        store.registerItems(package, tooMany);

        GameItems.ItemInput[] memory duplicate = new GameItems.ItemInput[](2);
        duplicate[0] = tooMany[0];
        duplicate[1] = tooMany[0];
        vm.prank(creatorB);
        vm.expectRevert(GameItems.BadItem.selector);
        store.registerItems(package, duplicate);

        GameItems.ItemInput[] memory badSku = new GameItems.ItemInput[](1);
        badSku[0] =
            GameItems.ItemInput({sku: "", price: 1, maxSupply: 0, uri: "", active: true, paymentToken: address(0)});
        vm.prank(creatorB);
        vm.expectRevert(GameItems.BadItem.selector);
        store.registerItems(package, badSku);

        vm.prank(owner);
        vm.expectRevert(GameItems.BadItem.selector);
        store.attestCreator(bytes32(0), creatorB);
        vm.prank(owner);
        vm.expectRevert(GameItems.BadItem.selector);
        store.attestCreator(package, address(0));
        vm.prank(creatorB);
        vm.expectRevert();
        store.attestCreator(package, creatorB);
    }

    function testPackageAdminCanManageOnlyItsOwnCreatorAttestation() public {
        bytes32 package = keccak256("dao-game");
        bytes32 otherPackage = keccak256("other-game");
        address admin = address(0xDA0);
        address creatorB = address(0xC0FFEE12);

        vm.expectEmit(true, true, true, true);
        emit GameItems.PackageAdminSet(package, admin, owner);
        vm.prank(owner);
        store.setPackageAdmin(package, admin);
        assertEq(store.packageAdmin(package), admin);

        // A stranger and another package's admin cannot manage this package.
        vm.prank(other);
        vm.expectRevert(GameItems.NotPackageAdmin.selector);
        store.attestCreator(package, creatorB);
        vm.prank(owner);
        store.setPackageAdmin(otherPackage, other);
        vm.prank(other);
        vm.expectRevert(GameItems.NotPackageAdmin.selector);
        store.attestCreator(package, creatorB);

        // The builder's admin wallet may attest itself and register its items.
        vm.prank(admin);
        store.attestCreator(package, admin);
        assertEq(store.creatorAttestation(package), admin);
        GameItems.ItemInput[] memory inputs = _creatorInputs(false, address(0));
        vm.prank(admin);
        store.registerItems(package, inputs);
        assertEq(store.getItem(store.tokenIdFor(package, "team-badge")).creator, admin);

        // The admin cannot change the package's admin, another package, or global settings.
        vm.prank(admin);
        vm.expectRevert();
        store.setPackageAdmin(package, other);
        vm.prank(admin);
        vm.expectRevert(GameItems.NotPackageAdmin.selector);
        store.unattestCreator(otherPackage);
        vm.prank(admin);
        vm.expectRevert();
        store.setPlatformFeeBps(0);

        // It can unattest its own package; clearing the role returns control to the owner.
        vm.prank(admin);
        store.unattestCreator(package);
        vm.prank(owner);
        store.setPackageAdmin(package, address(0));
        vm.prank(admin);
        vm.expectRevert(GameItems.NotPackageAdmin.selector);
        store.attestCreator(package, creatorB);
        vm.prank(owner);
        store.attestCreator(package, creatorB);
        assertEq(store.creatorAttestation(package), creatorB);

        vm.prank(owner);
        vm.expectRevert(GameItems.BadItem.selector);
        store.setPackageAdmin(bytes32(0), admin);
    }
}
