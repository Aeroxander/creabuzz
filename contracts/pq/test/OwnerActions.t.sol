// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqBase} from "./PqBase.sol";
import {PQAccount} from "../src/PQAccount.sol";

/// What only the owner's signature can change: revoke, revokeAll, rekeyGrant, rotateOwner and withdraw.
contract OwnerActionsTest is PqBase {
    bytes32 internal constant G1 = keccak256("grant one");
    bytes32 internal constant G2 = keccak256("grant two");

    // ---- revoke ------------------------------------------------------------------------------------------------

    function test_revoke_endsOneGrantForGood() public {
        _stdGrant(G1);
        _stdGrant(G2);
        _pay(G1, SHOP, 10e6);
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("revoke", _plus(_d(dl), "grantId", _b(G1)));
        vm.expectEmit(true, false, false, false, address(account));
        emit PQAccount.Revoked(G1);
        account.revoke(G1, dl, owner.ex, sig);
        (PQAccount.Grant memory g,, bool live) = account.getGrant(G1);
        assertTrue(g.revoked);
        assertFalse(live);
        uint48 payDl = _deadline();
        bytes memory paySig = _paySigFor(agent, G1, SHOP, 10e6, payDl);
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G1, SHOP, 10e6, payDl, agent.ex, paySig);
        // revoking again, or an id that was never granted, is refused
        uint48 dl2 = _deadline();
        bytes memory again = _ownerSig("revoke", _plus(_d(dl2), "grantId", _b(G1)));
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.revoke(G1, dl2, owner.ex, again);
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.revoke(keccak256("never"), dl2, owner.ex, again);
        // the other grant is not touched
        _pay(G2, SHOP2, 10e6);
        assertEq(_bal(SHOP2), 10e6);
        // what was already paid stays paid
        assertEq(_bal(SHOP), 10e6);
    }

    function test_revoke_aRevokedIdCanNotBeGrantedAgain() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        account.revoke(G1, dl, owner.ex, _ownerSig("revoke", _plus(_d(dl), "grantId", _b(G1))));
        PQAccount.GrantParams memory p = _params(
            G1, agent, _recipients1(), 10e6, 10e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        vm.expectRevert(PQAccount.GrantExists.selector);
        account.grant(p, _deadline(), "", "");
    }

    // ---- revokeAll ---------------------------------------------------------------------------------------------

    function test_revokeAll_killsEveryGrantAtOnceAndNewOnesWork() public {
        _stdGrant(G1);
        _stdGrant(G2);
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("revokeAll", _d(dl));
        vm.expectEmit(false, false, false, true, address(account));
        emit PQAccount.RevokedAll(1);
        account.revokeAll(dl, owner.ex, sig);
        assertEq(account.epoch(), 1);
        (,, bool live1) = account.getGrant(G1);
        (,, bool live2) = account.getGrant(G2);
        assertFalse(live1);
        assertFalse(live2);
        uint48 payDl = _deadline();
        // a payment signed before is refused as well: its epoch is no longer the account's
        bytes memory old = _sign(agent, "-", "pay", block.chainid, address(account), 0, 0, _payKv(G1, address(dollar), SHOP, 10e6, payDl));
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G1, SHOP, 10e6, payDl, agent.ex, old);
        bytes memory fresh = _paySigFor(agent, G2, SHOP, 10e6, payDl);
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G2, SHOP, 10e6, payDl, agent.ex, fresh);
        // a rekey of a dead grant does not bring it back
        uint48 dl2 = _deadline();
        Key memory second = _key(keccak256("a second agent"));
        _register(second);
        bytes memory rekey = _ownerSig("rekeyGrant", _plus(_plus(_d(dl2), "grantId", _b(G1)), "newOperatorKeyHash", _b(second.hash)));
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.rekeyGrant(G1, second.hash, dl2, owner.ex, rekey);
        // a grant made now lives in the new epoch
        bytes32 g3 = keccak256("grant three");
        _stdGrant(g3);
        _pay(g3, SHOP, 10e6);
        assertEq(_bal(SHOP), 10e6);
    }

    // ---- rekeyGrant --------------------------------------------------------------------------------------------

    function test_rekeyGrant_keepsWhatWasSpentAndTheNonce() public {
        _stdGrant(G1);
        _pay(G1, SHOP, 100e6);
        Key memory second = _key(keccak256("a second agent"));
        _register(second);
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("rekeyGrant", _plus(_plus(_d(dl), "grantId", _b(G1)), "newOperatorKeyHash", _b(second.hash)));
        vm.expectEmit(true, false, false, true, address(account));
        emit PQAccount.GrantRekeyed(G1, agent.hash, second.hash);
        account.rekeyGrant(G1, second.hash, dl, owner.ex, sig);
        (PQAccount.Grant memory g,,) = account.getGrant(G1);
        assertEq(g.operatorKeyHash, second.hash);
        assertEq(g.spent, 100e6, "rotation never refreshes a budget");
        assertEq(g.nonce, 1);
        assertEq(g.totalAllowance, 250e6);
        // nothing the old key signs is accepted again
        uint48 payDl = _deadline();
        bytes memory byOld = _paySigFor(agent, G1, SHOP, 10e6, payDl);
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.pay(G1, SHOP, 10e6, payDl, agent.ex, byOld);
        // the new key pays with the carried nonce, and the budget that is left is 150
        account.pay(G1, SHOP, 100e6, payDl, second.ex, _paySigFor(second, G1, SHOP, 100e6, payDl));
        bytes memory over = _paySigFor(second, G1, SHOP, 51e6, payDl);
        vm.expectRevert(PQAccount.OverAllowance.selector);
        account.pay(G1, SHOP, 51e6, payDl, second.ex, over);
    }

    function test_rekeyGrant_refusesTheOwnerRecoveryOrSameKeyAndUnregisteredKeys() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.rekeyGrant(G1, owner.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.rekeyGrant(G1, recovery.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.rekeyGrant(G1, agent.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.rekeyGrant(G1, bytes32(0), dl, "", "");
        Key memory stranger = _key(keccak256("unregistered"));
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        account.rekeyGrant(G1, stranger.hash, dl, "", "");
    }

    // ---- rotateOwner -------------------------------------------------------------------------------------------

    function test_rotateOwner_newKeyActsOldKeyDoesNotGrantsStay() public {
        _stdGrant(G1);
        Key memory next = _key(keccak256("the next owner"));
        _register(next);
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("rotateOwner", _plus(_d(dl), "newOwnerKeyHash", _b(next.hash)));
        vm.expectEmit(false, false, false, true, address(account));
        emit PQAccount.OwnerRotated(owner.hash, next.hash);
        account.rotateOwner(next.hash, dl, owner.ex, sig);
        assertEq(account.ownerKeyHash(), next.hash);
        // grants and their epoch stay
        assertEq(account.epoch(), 0);
        _pay(G1, SHOP, 10e6);
        // the old owner key is no longer the owner
        uint48 dl2 = _deadline();
        bytes memory old = _ownerSig("revokeAll", _d(dl2));
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.revokeAll(dl2, owner.ex, old);
        // the new one is, with the nonce that carried over
        bytes memory fresh = _sign(next, "-", "revokeAll", block.chainid, address(account), 0, account.ownerNonce(), _d(dl2));
        account.revokeAll(dl2, next.ex, fresh);
        assertEq(account.epoch(), 1);
    }

    function test_rotateOwner_refusesTheRecoveryKeyTheSameKeyZeroAndUnregistered() public {
        uint48 dl = _deadline();
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.rotateOwner(recovery.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.rotateOwner(owner.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.rotateOwner(bytes32(0), dl, "", "");
        Key memory stranger = _key(keccak256("unregistered"));
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        account.rotateOwner(stranger.hash, dl, "", "");
    }

    // ---- withdraw ----------------------------------------------------------------------------------------------

    function test_withdraw_hasNoCapAndMovesExactlyTheAmount() public {
        _stdGrant(G1);
        uint256 before = _bal(address(account));
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("withdraw", _plus(_plus(_plus(_d(dl), "token", _a(address(dollar))), "to", _a(FOUNDER)), "amount", _u(before)));
        vm.expectEmit(true, true, false, true, address(account));
        emit PQAccount.Withdrawn(address(dollar), FOUNDER, before);
        account.withdraw(address(dollar), FOUNDER, before, dl, owner.ex, sig);
        assertEq(_bal(FOUNDER), before, "all of it, more than any grant allows");
        assertEq(_bal(address(account)), 0);
        // a grant then has nothing to pay out of
        uint48 payDl = _deadline();
        bytes memory paySig = _paySigFor(agent, G1, SHOP, 10e6, payDl);
        vm.expectRevert(PQAccount.TransferFailed.selector);
        account.pay(G1, SHOP, 10e6, payDl, agent.ex, paySig);
    }

    function test_withdraw_refusesZeroAmountAndBadRecipients() public {
        uint48 dl = _deadline();
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.withdraw(address(dollar), FOUNDER, 0, dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.withdraw(address(dollar), address(0), 1, dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.withdraw(address(dollar), address(account), 1, dl, "", "");
    }

    function test_withdraw_signatureCoversTokenRecipientAndAmount() public {
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("withdraw", _plus(_plus(_plus(_d(dl), "token", _a(address(dollar))), "to", _a(FOUNDER)), "amount", _u(10e6)));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.withdraw(address(dollar), FOUNDER, 11e6, dl, owner.ex, sig);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.withdraw(address(dollar), STRANGER, 10e6, dl, owner.ex, sig);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.withdraw(address(this), FOUNDER, 10e6, dl, owner.ex, sig);
        account.withdraw(address(dollar), FOUNDER, 10e6, dl, owner.ex, sig);
        assertEq(_bal(FOUNDER), 10e6);
    }

    // ---- only an owner signature changes any of it -------------------------------------------------------------

    function test_everyOwnerActionRefusesAnyOtherKey() public {
        _stdGrant(G1);
        Key memory second = _key(keccak256("a second agent"));
        _register(second);
        uint48 dl = _deadline();
        Key[3] memory others = [agent, recovery, _key(keccak256("a stranger's key"))];
        for (uint256 i = 0; i < 3; i++) {
            Key memory who = others[i];
            bytes memory s1 = _ownerSigFor(who, "revoke", _plus(_d(dl), "grantId", _b(G1)));
            vm.expectRevert(PQAccount.WrongKey.selector);
            account.revoke(G1, dl, who.ex, s1);
            bytes memory s2 = _ownerSigFor(who, "revokeAll", _d(dl));
            vm.expectRevert(PQAccount.WrongKey.selector);
            account.revokeAll(dl, who.ex, s2);
            bytes memory s3 = _ownerSigFor(who, "rekeyGrant", _plus(_plus(_d(dl), "grantId", _b(G1)), "newOperatorKeyHash", _b(second.hash)));
            vm.expectRevert(PQAccount.WrongKey.selector);
            account.rekeyGrant(G1, second.hash, dl, who.ex, s3);
            bytes memory s4 = _ownerSigFor(who, "withdraw", _plus(_plus(_plus(_d(dl), "token", _a(address(dollar))), "to", _a(FOUNDER)), "amount", _u(1)));
            vm.expectRevert(PQAccount.WrongKey.selector);
            account.withdraw(address(dollar), FOUNDER, 1, dl, who.ex, s4);
            // the right key with their signature
            vm.expectRevert(PQAccount.BadSignature.selector);
            account.revokeAll(dl, owner.ex, s2);
            vm.expectRevert(PQAccount.BadSignature.selector);
            account.withdraw(address(dollar), FOUNDER, 1, dl, owner.ex, s4);
            vm.expectRevert(PQAccount.BadSignature.selector);
            account.rekeyGrant(G1, second.hash, dl, owner.ex, s3);
        }
        (PQAccount.Grant memory kept,,) = account.getGrant(G1);
        assertEq(kept.operatorKeyHash, agent.hash);
        assertEq(account.epoch(), 0);
        assertEq(_bal(FOUNDER), 0);
        (PQAccount.Grant memory g,,) = account.getGrant(G1);
        assertFalse(g.revoked);
    }

    function test_theOwnerSignsWithTheOwnerContextOnly() public {
        uint48 dl = _deadline();
        // the owner's key under the operator's or the recovery key's context is not an owner authorization
        bytes memory asOperator = _sign(owner, "operator", "revokeAll", block.chainid, address(account), 0, 0, _d(dl));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.revokeAll(dl, owner.ex, asOperator);
        bytes memory asRecovery = _sign(owner, "recovery", "revokeAll", block.chainid, address(account), 0, 0, _d(dl));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.revokeAll(dl, owner.ex, asRecovery);
        // a message of another kind is not this kind
        bytes memory otherKind = _ownerSig("cancelRecovery", _d(dl));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.revokeAll(dl, owner.ex, otherKind);
    }

    function test_ownerAuthorizationsAreSpentAndExpire() public {
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("revokeAll", _d(dl));
        account.revokeAll(dl, owner.ex, sig);
        assertEq(account.ownerNonce(), 1);
        // the same signature again: its nonce and its epoch are behind
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.revokeAll(dl, owner.ex, sig);
        // after its deadline
        uint48 short = uint48(block.timestamp + 30);
        bytes memory late = _ownerSig("revokeAll", _d(short));
        vm.warp(short + 1);
        vm.expectRevert(PQAccount.Expired.selector);
        account.revokeAll(short, owner.ex, late);
    }

    function test_everyAuthorizationIsForOneAccountChainAndEpoch() public {
        uint48 dl = _deadline();
        PQAccount other = PQAccount(factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, keccak256("other")));
        bytes memory forOther = _sign(owner, "-", "revokeAll", block.chainid, address(other), 0, 0, _d(dl));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.revokeAll(dl, owner.ex, forOther);
        bytes memory forChain = _sign(owner, "-", "revokeAll", block.chainid + 1, address(account), 0, 0, _d(dl));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.revokeAll(dl, owner.ex, forChain);
        bytes memory forEpoch = _sign(owner, "-", "revokeAll", block.chainid, address(account), 7, 0, _d(dl));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.revokeAll(dl, owner.ex, forEpoch);
    }
}
