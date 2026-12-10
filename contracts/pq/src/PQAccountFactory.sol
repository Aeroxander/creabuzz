// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PQAccount, IPQKeyRegistry} from "./PQAccount.sol";
import {IMLDSA65Verifier} from "./IMLDSA65Verifier.sol";

/// Creates PQAccounts as EIP-1167 minimal clones of one implementation, each at an address that commits to its whole
/// configuration (owner key, recovery key, recovery delay, salt) and initialized in the transaction that creates it.
/// Whoever sends `create` first, with whatever intent, gets the same account with the same keys: there is nothing to
/// front-run, and no moment at which a clone exists without its keys. The factory has no owner and no other function. Both keys must already be in the key registry (PQKeyRegistry.sol).
contract PQAccountFactory {
    PQAccount public immutable IMPLEMENTATION;
    IMLDSA65Verifier public immutable VERIFIER;
    IPQKeyRegistry public immutable KEYS;

    event AccountCreated(address indexed account, bytes32 ownerKeyHash, bytes32 recoveryKeyHash, uint64 recoveryDelay, bytes32 salt);

    error CreateFailed();

    constructor(IMLDSA65Verifier verifier, IPQKeyRegistry keys) {
        VERIFIER = verifier;
        KEYS = keys;
        IMPLEMENTATION = new PQAccount(verifier, keys);
    }

    function create(bytes32 ownerKeyHash, bytes32 recoveryKeyHash, uint64 recoveryDelay, bytes32 salt) external returns (address account) {
        bytes32 s = keccak256(abi.encode(ownerKeyHash, recoveryKeyHash, recoveryDelay, salt));
        bytes memory code = _cloneCode();
        assembly {
            account := create2(0, add(code, 0x20), mload(code), s)
        }
        if (account == address(0)) revert CreateFailed();
        PQAccount(account).initialize(ownerKeyHash, recoveryKeyHash, recoveryDelay);
        emit AccountCreated(account, ownerKeyHash, recoveryKeyHash, recoveryDelay, salt);
    }

    function addressOf(bytes32 ownerKeyHash, bytes32 recoveryKeyHash, uint64 recoveryDelay, bytes32 salt) external view returns (address) {
        bytes32 s = keccak256(abi.encode(ownerKeyHash, recoveryKeyHash, recoveryDelay, salt));
        return address(uint160(uint256(keccak256(abi.encodePacked(bytes1(0xff), address(this), s, keccak256(_cloneCode()))))));
    }

    /// EIP-1167: a proxy that delegatecalls IMPLEMENTATION and nothing else, with no way to change its target.
    function _cloneCode() internal view returns (bytes memory) {
        return abi.encodePacked(hex"3d602d80600a3d3981f3363d3d373d3d3d363d73", address(IMPLEMENTATION), hex"5af43d82803e903d91602b57fd5bf3");
    }
}
