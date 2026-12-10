// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqBase} from "./PqBase.sol";
import {PQAccount} from "../src/PQAccount.sol";

/// The bytes the account says each role signs equal the bytes the shared core code builds, for every kind of message.
contract ParityTest is PqBase {
    bytes32 internal constant G1 = keccak256("grant one");
    uint48 internal constant DL = 1_900_000_000;

    function _coreOf(string memory kind, uint64 nonce, string[] memory kv) internal returns (bytes memory) {
        return _coreMessage(kind, block.chainid, address(account), account.epoch(), nonce, kv);
    }

    function test_theAccountsOwnerMessagesAreTheCoresMessages() public {
        bytes32 other = keccak256("another hash");
        assertEq(account.ownerMessage(2, DL, abi.encode(G1)), _coreOf("revoke", 0, _plus(_d(DL), "grantId", _b(G1))));
        assertEq(account.ownerMessage(3, DL, ""), _coreOf("revokeAll", 0, _d(DL)));
        assertEq(
            account.ownerMessage(4, DL, abi.encode(G1, other)),
            _coreOf("rekeyGrant", 0, _plus(_plus(_d(DL), "grantId", _b(G1)), "newOperatorKeyHash", _b(other)))
        );
        assertEq(account.ownerMessage(5, DL, abi.encode(other)), _coreOf("rotateOwner", 0, _plus(_d(DL), "newOwnerKeyHash", _b(other))));
        assertEq(
            account.ownerMessage(6, DL, abi.encode(address(dollar), FOUNDER, uint256(123e6))),
            _coreOf("withdraw", 0, _plus(_plus(_plus(_d(DL), "token", _a(address(dollar))), "to", _a(FOUNDER)), "amount", _u(123e6)))
        );
        assertEq(account.ownerMessage(7, DL, ""), _coreOf("cancelRecovery", 0, _d(DL)));
        assertEq(
            account.ownerMessage(8, DL, abi.encode(other)),
            _coreOf("scheduleRecoveryKey", 0, _plus(_d(DL), "newRecoveryKeyHash", _b(other)))
        );
    }

    function test_theAccountsGrantMessageIsTheCoresMessage() public {
        PQAccount.GrantParams memory p = _params(G1, agent, _recipients2(), 100e6, 250e6, 1_800_000_100, 1_800_086_400);
        assertEq(account.ownerMessage(1, DL, abi.encode(p)), _coreOf("grant", 0, _grantValues(p, DL)));
    }

    function test_theAccountsRecoveryMessageIsTheCoresMessage() public {
        bytes32 a = keccak256("a");
        bytes32 b = keccak256("b");
        assertEq(
            account.recoveryMessage(32, DL, abi.encode(a, b)),
            _coreOf("initiateRecovery", 0, _plus(_plus(_d(DL), "newOwnerKeyHash", _b(a)), "newRecoveryKeyHash", _b(b)))
        );
    }

    function test_theAccountsPayMessageIsTheCoresMessageAndFollowsTheNonce() public {
        _stdGrant(G1);
        assertEq(account.payMessage(G1, SHOP, 10e6, DL), _coreOf("pay", 0, _payKv(G1, address(dollar), SHOP, 10e6, DL)));
        _pay(G1, SHOP, 10e6);
        assertEq(account.payMessage(G1, SHOP, 10e6, DL), _coreOf("pay", 1, _payKv(G1, address(dollar), SHOP, 10e6, DL)));
    }

    function test_theDomainAndContextsAreTheCores() public view {
        assertEq(account.DOMAIN(), 0x5b42769165fe45b56abd252ad5c098aebd60367f3cc4f2fb1cf5e6f6138472a1);
        assertEq(string(account.CTX_OWNER()), "grift.world/pq-account/v2/owner");
        assertEq(string(account.CTX_OPERATOR()), "grift.world/pq-account/v2/operator");
        assertEq(string(account.CTX_RECOVERY()), "grift.world/pq-account/v2/recovery");
        assertEq(account.MAX_RECIPIENTS(), 16);
        assertEq(account.SIGNATURE_BYTES(), 3309);
    }
}
