// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqBase} from "./PqBase.sol";
import {PQAccount} from "../src/PQAccount.sol";
import {console2} from "forge-std/console2.sol";

/// What the steps cost, printed so that the documents can quote them. The payment's and the key's ceilings sit just above
/// the figures the card and the documents state (a payment about 1.9 million as a whole transaction, of which about 1.58
/// million is the checking measured here; a key about 10.4 million), so a contract change that makes them dearer fails
/// here and the figures are then said again. A block of 30 million gas holds each of them.
contract GasTest is PqBase {
    bytes32 internal constant G1 = keccak256("grant one");

    function test_gasOfRegisterCreateGrantAndPay() public {
        Key memory fresh = _key(keccak256("a key to register"));
        uint256 g = gasleft();
        registry.register(fresh.pk);
        uint256 register_ = g - gasleft();

        g = gasleft();
        factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, keccak256("gas"));
        uint256 create_ = g - gasleft();

        PQAccount.GrantParams memory p = _params(
            G1, agent, _recipients2(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        uint48 dl = _deadline();
        bytes memory gsig = _ownerSig("grant", _grantValues(p, dl));
        g = gasleft();
        account.grant(p, dl, owner.ex, gsig);
        uint256 grant_ = g - gasleft();

        bytes memory psig = _paySigFor(agent, G1, SHOP, 10e6, dl);
        g = gasleft();
        account.pay(G1, SHOP, 10e6, dl, agent.ex, psig);
        uint256 pay_ = g - gasleft();

        uint48 rdl = _deadline();
        bytes memory rsig = _ownerSig("revoke", _plus(_d(rdl), "grantId", _b(G1)));
        g = gasleft();
        account.revoke(G1, rdl, owner.ex, rsig);
        uint256 revoke_ = g - gasleft();

        console2.log("gas: register a key   ", register_);
        console2.log("gas: create an account", create_);
        console2.log("gas: give a grant     ", grant_);
        console2.log("gas: pay inside a grant", pay_);
        console2.log("gas: revoke a grant   ", revoke_);
        assertLt(register_, 10_800_000);
        assertLt(create_, 600_000);
        assertLt(grant_, 4_000_000);
        assertLt(pay_, 1_700_000);
        assertLt(revoke_, 3_000_000);
    }
}
