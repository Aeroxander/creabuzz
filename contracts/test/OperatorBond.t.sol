// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {BLS12381} from "../src/BLS12381.sol";
import {OperatorBond, IStakeToken, IPaywallAccess} from "../src/OperatorBond.sol";

contract MockStakeToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        if (balanceOf[msg.sender] < amount) return false;
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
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

contract MockPaywall {
    mapping(bytes32 => uint64) public accessCount;

    function setAccessCount(bytes32 contentId, uint64 count) external {
        accessCount[contentId] = count;
    }
}

/// @dev Calls the library from an external frame so reverts can be expected.
contract HashHarness {
    function hashToG1(bytes memory message, bytes memory dst) external view returns (bytes memory) {
        return BLS12381.hashToG1(message, dst);
    }

    function requireValidG2(bytes memory point) external view {
        BLS12381.requireValidG2(point);
    }
}

/// Keys below come from the Rust Seal code
/// (crates/buzz-sealed/tests/operator_bond_vectors.rs checks they match):
/// master seed [9; 32], chain 84532, paywall 0x2222…22, post 0x4242…42.
contract OperatorBondTest is Test {
    uint64 constant CHAIN_ID = 84532;
    address constant PAYWALL = 0x2222222222222222222222222222222222222222;
    bytes32 constant POST = 0x4242424242424242424242424242424242424242424242424242424242424242;
    bytes32 constant NAMESPACE = 0x190cf58f330b8c29cc8deaeb9e3b72dad9a50b39c8b35f06723aa999cfe6f005;

    bytes constant MPK =
        hex"0000000000000000000000000000000016d8738f74625a3fe5d4969dfb32078491e190cbb40c522c1de4d480b42da1c181118d0fa105ab7016a274e79909efae000000000000000000000000000000000331ada1a4cc1e722aa62c08bc64078a42dbdce03cc9908e766bede09c12bbfd909eee0629939a8c7936ab7c78a4cb2f00000000000000000000000000000000031f7424761ece891abe0e1a526b88f9b1c3f4d268b6b9121036748ec1ccd9c387d8ee8e7bb2d710860744fb08e576c60000000000000000000000000000000002371abe679cfc1a34f6f855332707e03bcc42fcb915ebf86f24463abe4ec1a437485bf0be6c6f12b5b9f17c8ac98e27";
    bytes constant OTHER_MPK =
        hex"0000000000000000000000000000000010b6f42901c50ea8a65401629ebceac08c54987b57a6793a7e3c2582f36e9e3fbb0ce443ea2f26042eaa27d4a34f6f78000000000000000000000000000000000b767844a4ebfd8c101fd81bb247bfeb241faa77325d45fa1b9af21403c63f1b0e1db5fc3f4633c82c764e3ee25d945c000000000000000000000000000000000ab011558206f795849b44577240c98e13e799a24d9922edce5a01e679fee3f5a55977e79982929b1e91c9ecec575f9a0000000000000000000000000000000003060634f89d57c634123cddd2ffd9b43216ad9575d3be51682990b7aad7d00f48f28bc7b1fbaf5d680278a5f30124f2";
    bytes constant USK =
        hex"000000000000000000000000000000001137ecdacc313a1ca557dc2a2edff6161070beaeff977c48b648a72382c1ab5df45591d6b6ffe0e3e76a04da679a25370000000000000000000000000000000010c6c5c0ad736e663436d64ac5337fd64c2f11596a1d7f2696d4c23d10f5e9bb58c21cf8a3db9b89bfd32fa9053527d2";
    bytes constant USK_OTHER_POST =
        hex"000000000000000000000000000000000eb1772cae5fa2d9721f81b12d62fc6b897e0fa5dfc360386532f9941d7bb1e07d88271ce211837e973b595ed372cf170000000000000000000000000000000006f3839b48abaede05bf87cfaf0ade3bccd35d84a05c126bf035bc633bae911ec1e8fda81be528b3ff77f76486b67482";

    uint256 constant MIN_STAKE = 1_000e6;
    uint64 constant UNBONDING = 14 days;

    MockStakeToken token;
    MockPaywall paywall;
    OperatorBond bond;
    HashHarness harness;

    address operator = makeAddr("operator");
    address other = makeAddr("other");
    address reporter = makeAddr("reporter");

    function setUp() public {
        vm.chainId(CHAIN_ID);
        vm.etch(PAYWALL, address(new MockPaywall()).code);
        paywall = MockPaywall(PAYWALL);
        token = new MockStakeToken();
        bond = new OperatorBond(
            IStakeToken(address(token)), IPaywallAccess(PAYWALL), MIN_STAKE, UNBONDING
        );
        harness = new HashHarness();
        _register(operator, bytes32(uint256(1)), MPK, 2_000e6);
    }

    function _register(address who, bytes32 serviceId, bytes memory mpk, uint256 stake) internal {
        token.mint(who, stake);
        vm.startPrank(who);
        token.approve(address(bond), stake);
        bond.register(serviceId, "https://keys.example.com", mpk, stake);
        vm.stopPrank();
    }

    function test_namespaceMatchesRust() public view {
        assertEq(bond.sealNamespace(), NAMESPACE);
    }

    function test_registersActiveOperator() public view {
        assertTrue(bond.isActive(operator));
        assertEq(bond.operatorOf(bytes32(uint256(1))), operator);
        address[] memory active = bond.activeOperators();
        assertEq(active.length, 1);
        assertEq(active[0], operator);
        assertEq(token.balanceOf(address(bond)), 2_000e6);
    }

    function test_recognisesReleasedKey() public view {
        assertTrue(bond.isKeyFor(operator, POST, USK));
        assertFalse(bond.isKeyFor(operator, POST, USK_OTHER_POST));
    }

    function test_slashesKeyReleasedBeforeAnyPurchase() public {
        vm.prank(reporter);
        bond.slashEarlyRelease(operator, POST, USK);

        assertEq(token.balanceOf(reporter), 1_000e6);
        assertEq(token.balanceOf(bond.BURN()), 1_000e6);
        assertEq(bond.getOperator(operator).stake, 0);
        assertTrue(bond.getOperator(operator).slashed);
        assertFalse(bond.isActive(operator));
        assertEq(bond.activeOperators().length, 0);

        vm.expectRevert(OperatorBond.AlreadySlashed.selector);
        bond.slashEarlyRelease(operator, POST, USK);
    }

    function test_noSlashOnceSomeoneHasAccess() public {
        paywall.setAccessCount(POST, 1);
        vm.expectRevert(abi.encodeWithSelector(OperatorBond.PostHasAccess.selector, uint64(1)));
        bond.slashEarlyRelease(operator, POST, USK);
    }

    function test_keyForAnotherPostIsNotProof() public {
        vm.expectRevert(OperatorBond.InvalidKey.selector);
        bond.slashEarlyRelease(operator, POST, USK_OTHER_POST);
    }

    function test_keyFromAnotherOperatorIsNotProof() public {
        _register(other, bytes32(uint256(2)), OTHER_MPK, 1_000e6);
        vm.expectRevert(OperatorBond.InvalidKey.selector);
        bond.slashEarlyRelease(other, POST, USK);
    }

    function test_wrongChainIsNotProof() public {
        vm.chainId(8453);
        vm.expectRevert(OperatorBond.InvalidKey.selector);
        bond.slashEarlyRelease(operator, POST, USK);
    }

    function test_exitingOperatorStaysSlashableUntilWithdrawn() public {
        vm.prank(operator);
        bond.requestExit();
        assertFalse(bond.isActive(operator));

        vm.prank(operator);
        vm.expectRevert(
            abi.encodeWithSelector(
                OperatorBond.StillUnbonding.selector, uint64(block.timestamp) + UNBONDING
            )
        );
        bond.withdraw();

        vm.prank(reporter);
        bond.slashEarlyRelease(operator, POST, USK);
        assertEq(token.balanceOf(reporter), 1_000e6);
    }

    function test_withdrawAfterUnbonding() public {
        vm.prank(operator);
        bond.requestExit();
        vm.warp(block.timestamp + UNBONDING);
        vm.prank(operator);
        bond.withdraw();
        assertEq(token.balanceOf(operator), 2_000e6);

        vm.expectRevert(OperatorBond.NothingToSlash.selector);
        bond.slashEarlyRelease(operator, POST, USK);
    }

    function test_registrationChecks() public {
        token.mint(other, 10_000e6);
        vm.startPrank(other);
        token.approve(address(bond), 10_000e6);

        vm.expectRevert(OperatorBond.ServiceIdTaken.selector);
        bond.register(bytes32(uint256(1)), "https://a.example.com", OTHER_MPK, MIN_STAKE);

        vm.expectRevert(OperatorBond.StakeTooLow.selector);
        bond.register(bytes32(uint256(2)), "https://a.example.com", OTHER_MPK, MIN_STAKE - 1);

        vm.expectRevert(OperatorBond.BadUrl.selector);
        bond.register(bytes32(uint256(2)), "http://a.example.com", OTHER_MPK, MIN_STAKE);

        bytes memory offCurve = OTHER_MPK;
        offCurve[255] = bytes1(uint8(offCurve[255]) ^ 1);
        vm.expectRevert();
        bond.register(bytes32(uint256(2)), "https://a.example.com", offCurve, MIN_STAKE);

        vm.expectRevert();
        bond.register(bytes32(uint256(2)), "https://a.example.com", new bytes(256), MIN_STAKE);

        bond.register(bytes32(uint256(2)), "https://a.example.com", OTHER_MPK, MIN_STAKE);
        vm.expectRevert(OperatorBond.AlreadyRegistered.selector);
        bond.register(bytes32(uint256(3)), "https://a.example.com", OTHER_MPK, MIN_STAKE);
        vm.stopPrank();

        assertEq(bond.activeOperators().length, 2);
    }

    function test_g2CheckRejectsJunk() public {
        vm.expectRevert();
        harness.requireValidG2(new bytes(255));
        harness.requireValidG2(MPK);
    }

    /// RFC 9380 appendix J.9.1 (BLS12381G1_XMD:SHA-256_SSWU_RO_).
    function test_hashToG1MatchesRfc9380() public view {
        bytes memory dst = "QUUX-V01-CS02-with-BLS12381G1_XMD:SHA-256_SSWU_RO_";
        assertEq(
            harness.hashToG1("", dst),
            bytes.concat(
                hex"00000000000000000000000000000000052926add2207b76ca4fa57a8734416c8dc95e24501772c814278700eed6d1e4e8cf62d9c09db0fac349612b759e79a1",
                hex"0000000000000000000000000000000008ba738453bfed09cb546dbb0783dbb3a5f1f566ed67bb6be0e8c67e2e81a4cc68ee29813bb7994998f3eae0c9c6a265"
            )
        );
        assertEq(
            harness.hashToG1("abc", dst),
            bytes.concat(
                hex"0000000000000000000000000000000003567bc5ef9c690c2ab2ecdf6a96ef1c139cc0b2f284dca0a9a7943388a49a3aee664ba5379a7655d3c68900be2f6903",
                hex"000000000000000000000000000000000b9c15f3fe6e5cf4211f346271d7b01c8f3b28be689c8429c85b67af215533311f0b8dfaaa154fa6b88176c229f2885d"
            )
        );
    }

    /// RFC 9380 appendix K.1 (expand_message_xmd SHA-256), msg "", len 0x20.
    function test_expandMessageXmdMatchesRfc9380() public pure {
        assertEq(
            BLS12381.expandMessageXmd("", "QUUX-V01-CS02-with-expander-SHA256-128", 0x20),
            hex"68a985b87eb6b46952128911f2a4412bbc302a9d759667f87f7a21d803f07235"
        );
    }
}
