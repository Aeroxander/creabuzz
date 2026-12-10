// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {DeployPq} from "../script/DeployPq.s.sol";
import {PqPins} from "../script/PqPins.sol";
import {PQAccountFactory} from "../src/PQAccountFactory.sol";
import {PQKeyRegistry} from "../src/PQKeyRegistry.sol";

/// The deploy script runs against the pin build (`out-pin`, see README.md) and deploys only pinned code. These tests
/// need that build: `node scripts/pq-pins-check.mjs --build-to contracts/pq/out-pin`.
contract DeployPqTest is Test {
    /// Each test writes to a folder of its own: the tests run side by side.
    string internal dir;

    function _config() internal view returns (DeployPq.Config memory) {
        return DeployPq.Config({pinOut: "out-pin", pinsFile: "pins.json", dir: dir, dollar: address(0)});
    }

    /// Call first in every test: names the test's folder and clears what an earlier run left in it.
    function _fresh(string memory name) internal {
        dir = string.concat("deployments/test/", name);
        string memory file = string.concat(dir, "/pq-31337.json");
        if (vm.exists(file)) vm.removeFile(file);
    }

    function _noFile() internal view {
        assertFalse(vm.exists(string.concat(dir, "/pq-31337.json")), "a refused deployment writes no record");
    }

    function test_deploysOnlyPinnedCodeAndWritesTheRecord() public {
        _fresh("test_deploysOnlyPinnedCodeAndWritesTheRecord");
        DeployPq script = new DeployPq();
        DeployPq.Deployed memory d = script.deploy(_config());
        string memory pins = vm.readFile("pins.json");
        PqPins.requirePinned(pins, "verifier", d.verifier);
        PqPins.requirePinned(pins, "registry", d.registry);
        PqPins.requirePinned(pins, "factory", d.factory);
        PqPins.requirePinned(pins, "implementation", d.implementation);
        assertEq(d.helper.codehash, PqPins.helperCodeHash(pins));
        assertEq(address(PQAccountFactory(d.factory).IMPLEMENTATION()), d.implementation);
        assertEq(address(PQAccountFactory(d.factory).KEYS()), d.registry);
        assertEq(address(PQAccountFactory(d.factory).VERIFIER()), d.verifier);
        assertEq(PQKeyRegistry(d.registry).F1600(), d.helper);

        string memory json = vm.readFile(string.concat(dir, "/pq-31337.json"));
        assertEq(vm.parseJsonAddress(json, ".factory"), d.factory);
        assertEq(vm.parseJsonAddress(json, ".implementation"), d.implementation);
        assertEq(vm.parseJsonAddress(json, ".registry"), d.registry);
        assertEq(vm.parseJsonAddress(json, ".verifier"), d.verifier);
        assertEq(vm.parseJsonAddress(json, ".helper"), d.helper);
        assertEq(vm.parseJsonUint(json, ".chainId"), 31_337);
        assertEq(vm.parseJsonUint(json, ".block"), block.number);
        assertEq(vm.parseJsonString(json, ".pins"), "grift.world/pq-account/v2");
        assertFalse(vm.keyExistsJson(json, ".dollar"), "no play dollar named, none recorded");
    }

    function test_recordsThePlayDollarWhenNamed() public {
        _fresh("test_recordsThePlayDollarWhenNamed");
        DeployPq.Config memory c = _config();
        c.dollar = address(0xd011a);
        new DeployPq().deploy(c);
        string memory json = vm.readFile(string.concat(dir, "/pq-31337.json"));
        assertEq(vm.parseJsonAddress(json, ".dollar"), address(0xd011a));
    }

    function test_refusesWhenThePinBuildIsMissing() public {
        _fresh("test_refusesWhenThePinBuildIsMissing");
        DeployPq.Config memory c = _config();
        c.pinOut = "out-pin/not-built";
        DeployPq script = new DeployPq();
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployPq.PinBuildMissing.selector, "out-pin/not-built/ZKNOX_dilithium65.sol/ZKNOX_dilithium65.json"
            )
        );
        script.deploy(c);
        _noFile();
    }

    function test_refusesTheDefaultBuildBecauseItsCodeIsNotThePinnedCode() public {
        _fresh("test_refusesTheDefaultBuildBecauseItsCodeIsNotThePinnedCode");
        // `out` holds the build the tests use: same sources and settings, other source names in its metadata, so its
        // code is not the code GRIFT's tools accept. It must never be deployed by mistake.
        DeployPq.Config memory c = _config();
        c.pinOut = "out";
        DeployPq script = new DeployPq();
        vm.expectPartialRevert(PqPins.WrongCode.selector);
        script.deploy(c);
        _noFile();
    }

    function test_refusesWhenADeployedHashIsNotTheListedOne() public {
        _fresh("test_refusesWhenADeployedHashIsNotTheListedOne");
        DeployPq.Config memory c = _config();
        c.pinsFile = "test/fixtures/pins-bad-hash.json";
        DeployPq script = new DeployPq();
        vm.expectPartialRevert(PqPins.WrongCode.selector);
        script.deploy(c);
        _noFile();
    }

    function test_refusesWhenAListedImmutableSlotIsOtherThanTheRealOne() public {
        _fresh("test_refusesWhenAListedImmutableSlotIsOtherThanTheRealOne");
        // the implementation's first slot moved by one byte: masking the wrong bytes gives another hash
        DeployPq.Config memory c = _config();
        c.pinsFile = "test/fixtures/pins-bad-slot.json";
        DeployPq script = new DeployPq();
        vm.expectPartialRevert(PqPins.WrongCode.selector);
        script.deploy(c);
        _noFile();
    }

    function test_refusesWhenADeployedSizeIsNotTheListedOne() public {
        _fresh("test_refusesWhenADeployedSizeIsNotTheListedOne");
        DeployPq.Config memory c = _config();
        c.pinsFile = "test/fixtures/pins-bad-size.json";
        DeployPq script = new DeployPq();
        vm.expectPartialRevert(PqPins.WrongSize.selector);
        script.deploy(c);
        _noFile();
    }

    function test_refusesAHelperThatIsNotTheListedOne() public {
        _fresh("test_refusesAHelperThatIsNotTheListedOne");
        DeployPq.Config memory c = _config();
        c.pinsFile = "test/fixtures/pins-bad-helper.json";
        DeployPq script = new DeployPq();
        vm.expectPartialRevert(PqPins.WrongCode.selector);
        script.deploy(c);
        _noFile();
    }

    function test_refusesAChainThatIsNotATestChain() public {
        _fresh("test_refusesAChainThatIsNotATestChain");
        DeployPq script = new DeployPq();
        DeployPq.Config memory c = _config();
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(DeployPq.NotATestChain.selector, 1));
        script.deploy(c);
        vm.chainId(137);
        vm.expectRevert(abi.encodeWithSelector(DeployPq.NotATestChain.selector, 137));
        script.deploy(c);
        _noFile();
        // Sepolia is a test chain
        vm.chainId(11_155_111);
        DeployPq.Deployed memory d = script.deploy(_config());
        assertTrue(d.factory.code.length > 0);
        assertTrue(vm.exists(string.concat(dir, "/pq-11155111.json")));
        vm.removeFile(string.concat(dir, "/pq-11155111.json"));
    }

    function test_theHelperHexIsTheVendoredRuntime() public view {
        // 21,622 bytes of runtime as 43,244 hex digits, kept unchanged from ETHDILITHIUM
        assertEq(bytes(vm.readFile("vendor/ethdilithium/test/f1600_170.hex")).length, 43_244);
    }
}
