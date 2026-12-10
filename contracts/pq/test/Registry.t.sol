// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqStack} from "./PqBase.sol";
import {PQKeyRegistry} from "../src/PQKeyRegistry.sol";
import {ZKNOX_dilithium65} from "ethdilithium/ZKNOX_dilithium65.sol";

/// The key registry: the only way a key becomes usable in an account.
contract RegistryTest is PqStack {
    function setUp() public {
        _deployStack();
    }

    function test_register_derivesTheHashTheCoreDerives() public {
        Key memory k = _key(FIXED_SEED);
        assertEq(k.pk.length, 1952);
        assertEq(k.ex.length, 38_112);
        // the same fixed seed and the same hash that packages/creaton-core/src/pq/mldsa.test.mjs pins
        assertEq(k.hash, FIXED_KEY_HASH);
        assertEq(registry.keyHashOf(k.pk), FIXED_KEY_HASH, "keyHashOf is the core's keyHashOf");
        vm.expectEmit(true, false, false, true, address(registry));
        emit PQKeyRegistry.KeyRegistered(FIXED_KEY_HASH, k.pk);
        assertEq(registry.register(k.pk), FIXED_KEY_HASH);
        assertTrue(registry.isRegistered(FIXED_KEY_HASH));
    }

    function test_expand_isByteForByteTheCoreExpandedKey() public {
        Key memory k = _key(FIXED_SEED);
        assertEq(registry.expand(k.pk), k.ex, "the on-chain expansion equals expandKey of the core");
    }

    function test_register_twiceChangesNothingAndLogsOnce() public {
        Key memory k = _key(FIXED_SEED);
        registry.register(k.pk);
        vm.recordLogs();
        assertEq(registry.register(k.pk), k.hash);
        assertEq(vm.getRecordedLogs().length, 0, "a second registration logs nothing");
    }

    function test_unregisteredKeyIsNotRegistered() public view {
        assertFalse(registry.isRegistered(FIXED_KEY_HASH));
        assertFalse(registry.isRegistered(bytes32(0)));
    }

    function test_register_refusesAKeyOfTheWrongLength() public {
        Key memory k = _key(FIXED_SEED);
        bytes memory shorter = new bytes(1951);
        bytes memory longer = new bytes(1953);
        for (uint256 i = 0; i < 1951; i++) {
            shorter[i] = k.pk[i];
        }
        for (uint256 i = 0; i < 1952; i++) {
            longer[i] = k.pk[i];
        }
        vm.expectRevert(PQKeyRegistry.BadKeyLength.selector);
        registry.register(shorter);
        vm.expectRevert(PQKeyRegistry.BadKeyLength.selector);
        registry.register(longer);
        vm.expectRevert(PQKeyRegistry.BadKeyLength.selector);
        registry.register("");
        assertFalse(registry.isRegistered(FIXED_KEY_HASH));
    }

    function test_register_refusesAnAllZeroKey() public {
        vm.expectRevert(PQKeyRegistry.DegenerateKey.selector);
        registry.register(new bytes(1952));
    }

    function test_register_refusesAKeyWithAnyAllZeroT1Polynomial() public {
        Key memory k = _key(FIXED_SEED);
        for (uint256 poly = 0; poly < 6; poly++) {
            bytes memory pk = k.pk;
            // t1 starts after rho (32 bytes): six polynomials of 320 bytes
            for (uint256 i = 0; i < 320; i++) {
                pk[32 + poly * 320 + i] = 0;
            }
            vm.expectRevert(PQKeyRegistry.DegenerateKey.selector);
            registry.register(pk);
        }
    }

    function test_registry_refusesAHelperWithOtherCode() public {
        vm.expectRevert(PQKeyRegistry.BadHelper.selector);
        new PQKeyRegistry(address(this)); // a contract that is not the helper
        vm.expectRevert(PQKeyRegistry.BadHelper.selector);
        new PQKeyRegistry(address(0xdead)); // an address with no code
        vm.expectRevert(PQKeyRegistry.BadHelper.selector);
        new PQKeyRegistry(address(registry)); // another contract of the same system
    }

    function test_verifier_refusesAHelperWithOtherCode() public {
        vm.expectRevert(ZKNOX_dilithium65.BadHelper.selector);
        new ZKNOX_dilithium65(address(this));
        vm.expectRevert(ZKNOX_dilithium65.BadHelper.selector);
        new ZKNOX_dilithium65(address(0xdead));
    }

    function test_expand_refusesWhenTheHelperCodeIsChangedLater() public {
        Key memory k = _key(FIXED_SEED);
        vm.etch(helper, hex"00");
        vm.expectRevert(PQKeyRegistry.BadHelper.selector);
        registry.expand(k.pk);
    }

    function test_expandedKeysDifferForDifferentKeys() public {
        Key memory a = _key(FIXED_SEED);
        Key memory b = _key(keccak256("another key"));
        assertTrue(a.hash != b.hash);
        assertTrue(registry.keyHashOf(a.pk) != registry.keyHashOf(b.pk));
    }
}
