// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqStack} from "./PqBase.sol";
import {PQAccount, IPQKeyRegistry} from "../src/PQAccount.sol";
import {IMLDSA65Verifier} from "../src/IMLDSA65Verifier.sol";
import {PQAccountFactory} from "../src/PQAccountFactory.sol";

/// The factory: one account per configuration, at an address that commits to it.
contract FactoryTest is PqStack {
    Key internal owner;
    Key internal recovery;

    function setUp() public {
        _deployStack();
        bytes32[] memory seeds = new bytes32[](2);
        seeds[0] = keccak256("factory owner");
        seeds[1] = keccak256("factory recovery");
        Key[] memory ks = _keys(seeds);
        owner = ks[0];
        recovery = ks[1];
        _register(owner);
        _register(recovery);
    }

    /// EIP-1167 clone code, written out here instead of asked of the factory.
    function _cloneCode() internal view returns (bytes memory) {
        return abi.encodePacked(
            hex"3d602d80600a3d3981f3363d3d373d3d3d363d73",
            address(factory.IMPLEMENTATION()),
            hex"5af43d82803e903d91602b57fd5bf3"
        );
    }

    function _create2Address(bytes32 ownerHash, bytes32 recoveryHash, uint64 delay, bytes32 salt)
        internal
        view
        returns (address)
    {
        bytes32 s = keccak256(abi.encode(ownerHash, recoveryHash, delay, salt));
        return address(
            uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(factory), s, keccak256(_cloneCode())))))
        );
    }

    function test_createdAddressIsAddressOfAndTheCreate2Rule() public {
        address predicted = factory.addressOf(owner.hash, recovery.hash, RECOVERY_DELAY, SALT);
        assertEq(predicted, _create2Address(owner.hash, recovery.hash, RECOVERY_DELAY, SALT));
        assertEq(predicted.code.length, 0, "nothing is there before creation");
        vm.expectEmit(true, false, false, true, address(factory));
        emit PQAccountFactory.AccountCreated(predicted, owner.hash, recovery.hash, RECOVERY_DELAY, SALT);
        address made = factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, SALT);
        assertEq(made, predicted);
        assertEq(made.code.length, 45, "an EIP-1167 clone");
        // what is left on chain is the clone's runtime: the init code's ten bytes of prefix are not kept
        assertEq(
            keccak256(made.code),
            keccak256(
                abi.encodePacked(
                    hex"363d3d373d3d3d363d73", address(factory.IMPLEMENTATION()), hex"5af43d82803e903d91602b57fd5bf3"
                )
            )
        );
        PQAccount a = PQAccount(made);
        assertEq(a.ownerKeyHash(), owner.hash);
        assertEq(a.recoveryKeyHash(), recovery.hash);
        assertEq(a.recoveryDelay(), RECOVERY_DELAY);
        assertEq(a.epoch(), 0);
        assertEq(address(a.VERIFIER()), address(verifier));
        assertEq(address(a.KEYS()), address(registry));
        assertEq(a.FACTORY(), address(factory));
    }

    function test_theAddressCommitsToTheWholeConfiguration() public view {
        address base = factory.addressOf(owner.hash, recovery.hash, RECOVERY_DELAY, SALT);
        assertTrue(base != factory.addressOf(recovery.hash, owner.hash, RECOVERY_DELAY, SALT));
        assertTrue(base != factory.addressOf(owner.hash, recovery.hash, RECOVERY_DELAY + 1, SALT));
        assertTrue(base != factory.addressOf(owner.hash, recovery.hash, RECOVERY_DELAY, keccak256("other")));
    }

    function test_createTwiceFails() public {
        factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, SALT);
        // a collision spends all the gas it is given, so give it a little
        vm.expectRevert(PQAccountFactory.CreateFailed.selector);
        factory.create{gas: 3_000_000}(owner.hash, recovery.hash, RECOVERY_DELAY, SALT);
        // a different salt is another account
        address second = factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, keccak256("second"));
        assertTrue(second != factory.addressOf(owner.hash, recovery.hash, RECOVERY_DELAY, SALT));
    }

    function test_anyoneMayCreateAndGetsTheSameAccount() public {
        vm.prank(address(0xABCD));
        address made = factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, SALT);
        assertEq(made, factory.addressOf(owner.hash, recovery.hash, RECOVERY_DELAY, SALT));
        assertEq(PQAccount(made).ownerKeyHash(), owner.hash, "whoever sends it, the keys are the same");
    }

    function test_bothKeysMustBeRegistered() public {
        Key memory unregistered = _key(keccak256("nobody registered this"));
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        factory.create(unregistered.hash, recovery.hash, RECOVERY_DELAY, SALT);
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        factory.create(owner.hash, unregistered.hash, RECOVERY_DELAY, SALT);
        // a hash that is the hash of some bytes that are no key is not registered either
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        factory.create(keccak256(new bytes(38_112)), recovery.hash, RECOVERY_DELAY, SALT);
        assertEq(factory.addressOf(owner.hash, recovery.hash, RECOVERY_DELAY, SALT).code.length, 0);
    }

    function test_theTwoKeysMustDifferAndNeitherMayBeZero() public {
        vm.expectRevert(PQAccount.BadConfig.selector);
        factory.create(owner.hash, owner.hash, RECOVERY_DELAY, SALT);
        vm.expectRevert(PQAccount.BadConfig.selector);
        factory.create(bytes32(0), recovery.hash, RECOVERY_DELAY, SALT);
        vm.expectRevert(PQAccount.BadConfig.selector);
        factory.create(owner.hash, bytes32(0), RECOVERY_DELAY, SALT);
    }

    function test_recoveryDelayBounds_sixtySecondsToNinetyDays() public {
        vm.expectRevert(PQAccount.BadConfig.selector);
        factory.create(owner.hash, recovery.hash, 59, SALT);
        vm.expectRevert(PQAccount.BadConfig.selector);
        factory.create(owner.hash, recovery.hash, 0, SALT);
        vm.expectRevert(PQAccount.BadConfig.selector);
        factory.create(owner.hash, recovery.hash, 90 days + 1, SALT);
        assertEq(PQAccount(factory.create(owner.hash, recovery.hash, 60, keccak256("a"))).recoveryDelay(), 60);
        assertEq(
            PQAccount(factory.create(owner.hash, recovery.hash, 90 days, keccak256("b"))).recoveryDelay(), 90 days
        );
        PQAccount a = PQAccount(factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, SALT));
        assertEq(a.MIN_RECOVERY_DELAY(), 60);
        assertEq(a.MAX_RECOVERY_DELAY(), 90 days);
    }

    function test_onlyTheFactoryInitializesAndOnlyOnce() public {
        PQAccount a = PQAccount(factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, SALT));
        vm.expectRevert(PQAccount.NotFactory.selector);
        a.initialize(recovery.hash, owner.hash, RECOVERY_DELAY);
        vm.prank(address(factory));
        vm.expectRevert(PQAccount.AlreadyInitialized.selector);
        a.initialize(recovery.hash, owner.hash, RECOVERY_DELAY);
        // the implementation holds no keys and can never be given any
        PQAccount impl = factory.IMPLEMENTATION();
        assertEq(impl.ownerKeyHash(), bytes32(0));
        vm.prank(address(factory));
        vm.expectRevert(PQAccount.AlreadyInitialized.selector);
        impl.initialize(owner.hash, recovery.hash, RECOVERY_DELAY);
        assertEq(a.ownerKeyHash(), owner.hash, "the account was not changed");
    }

    function test_factoryRefusesAVerifierOrRegistryWithNoCode() public {
        vm.expectRevert(PQAccount.BadConfig.selector);
        new PQAccountFactory(IMLDSA65Verifier(address(0xdead)), IPQKeyRegistry(address(registry)));
        vm.expectRevert(PQAccount.BadConfig.selector);
        new PQAccountFactory(IMLDSA65Verifier(address(verifier)), IPQKeyRegistry(address(0xdead)));
    }
}
