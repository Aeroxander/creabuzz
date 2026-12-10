// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqBase} from "./PqBase.sol";

/// Every runtime fits under the chain's 24,576-byte limit, so no chain needs a size flag, and each has the size GRIFT lists.
contract SizeTest is PqBase {
    uint256 internal constant LIMIT = 24_576;

    function _listed(string memory name) internal view returns (uint256) {
        return vm.parseJsonUint(vm.readFile("pins.json"), string.concat(".", name, ".bytes"));
    }

    function test_everyRuntimeIsUnderTheChainLimit() public {
        emit log_named_uint("helper     ", helper.code.length);
        emit log_named_uint("verifier   ", address(verifier).code.length);
        emit log_named_uint("registry   ", address(registry).code.length);
        emit log_named_uint("factory    ", address(factory).code.length);
        emit log_named_uint("account    ", address(account).code.length);
        emit log_named_uint("implement. ", address(factory.IMPLEMENTATION()).code.length);
        assertLt(helper.code.length, LIMIT);
        assertLt(address(verifier).code.length, LIMIT);
        assertLt(address(registry).code.length, LIMIT);
        assertLt(address(factory).code.length, LIMIT);
        assertLt(address(factory.IMPLEMENTATION()).code.length, LIMIT);
    }

    function test_everyRuntimeHasTheSizeGriftLists() public view {
        assertEq(helper.code.length, 21_622);
        assertEq(address(verifier).code.length, _listed("verifier"));
        assertEq(address(registry).code.length, _listed("registry"));
        assertEq(address(factory).code.length, _listed("factory"));
        assertEq(address(factory.IMPLEMENTATION()).code.length, _listed("implementation"));
        assertEq(_listed("verifier"), 21_638);
        assertEq(_listed("implementation"), 15_070);
        assertEq(_listed("factory"), 1605);
        assertEq(_listed("registry"), 6240);
    }

    function test_theHelperIsTheOneTheContractsPin() public view {
        assertEq(helper.codehash, vm.parseJsonBytes32(vm.readFile("pins.json"), ".f1600CodeHash"));
        assertEq(helper.codehash, 0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b);
    }
}
