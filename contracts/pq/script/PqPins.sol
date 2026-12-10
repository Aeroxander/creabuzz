// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Vm.sol";

/// @notice Checks deployed code against `pins.json`, the list of code hashes GRIFT's tools accept (copied unchanged from
/// their repository; see THIRD-PARTY.md). A pinned hash is the Keccak-256 of the deployed code with its immutable slots
/// (addresses fixed at construction) zeroed, so it is the same wherever the contract was deployed. Used by the deploy
/// script and by the tests; unaudited, test networks only.
library PqPins {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    /// @notice The code at an address is not the code `pins.json` lists for `name`.
    error WrongCode(string name, bytes32 expected, bytes32 got);
    /// @notice The code at an address has another length than `pins.json` lists for `name`.
    error WrongSize(string name, uint256 expected, uint256 got);
    /// @notice A listed immutable slot lies outside the code.
    error SlotOutsideCode(string name, uint256 start, uint256 length);

    /// @dev The most immutable slots one contract may list. The largest in `pins.json` has eight.
    uint256 internal constant MAX_SLOTS = 32;

    /// @notice The Keccak-256 of `deployed`'s code with the immutable slots `pins.json` lists for `name` zeroed.
    function maskedCodeHash(string memory pinsJson, string memory name, address deployed)
        internal
        view
        returns (bytes32)
    {
        bytes memory code = deployed.code;
        for (uint256 i = 0; i < MAX_SLOTS; i++) {
            string memory path = string.concat(".", name, ".immutables[", vm.toString(i), "]");
            if (!vm.keyExistsJson(pinsJson, path)) break;
            uint256[] memory slot = vm.parseJsonUintArray(pinsJson, path);
            if (slot.length != 2 || slot[0] + slot[1] > code.length) {
                revert SlotOutsideCode(name, slot.length > 0 ? slot[0] : 0, slot.length > 1 ? slot[1] : 0);
            }
            for (uint256 j = 0; j < slot[1]; j++) {
                code[slot[0] + j] = 0;
            }
        }
        return keccak256(code);
    }

    /// @notice Reverts unless the code at `deployed` is exactly what `pins.json` lists for `name`: its length and its
    /// masked hash.
    function requirePinned(string memory pinsJson, string memory name, address deployed) internal view {
        uint256 size = vm.parseJsonUint(pinsJson, string.concat(".", name, ".bytes"));
        if (deployed.code.length != size) revert WrongSize(name, size, deployed.code.length);
        bytes32 expected = vm.parseJsonBytes32(pinsJson, string.concat(".", name, ".maskedCodeHash"));
        bytes32 got = maskedCodeHash(pinsJson, name, deployed);
        if (got != expected) revert WrongCode(name, expected, got);
    }

    /// @notice The Keccak-f[1600] helper's runtime code hash that `pins.json` lists.
    function helperCodeHash(string memory pinsJson) internal pure returns (bytes32) {
        return vm.parseJsonBytes32(pinsJson, ".f1600CodeHash");
    }

    /// @notice The version name `pins.json` carries.
    function version(string memory pinsJson) internal pure returns (string memory) {
        return vm.parseJsonString(pinsJson, ".version");
    }
}
