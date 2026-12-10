// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqBase} from "./PqBase.sol";
import {PQAccount} from "../src/PQAccount.sol";

/// A grant, and a payment inside it: what is paid, what is refused, and why.
contract GrantPayTest is PqBase {
    bytes32 internal constant G1 = keccak256("grant one");

    // ---- the grant ---------------------------------------------------------------------------------------------

    function test_grant_storesTheGrantAndLogsIt() public {
        PQAccount.GrantParams memory p = _params(
            G1, agent, _recipients2(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        vm.expectEmit(true, false, false, false, address(account));
        emit PQAccount.Granted(G1, p, 0);
        _grant(p);
        (PQAccount.Grant memory g, address[] memory recipients, bool live) = account.getGrant(G1);
        assertEq(g.operatorKeyHash, agent.hash);
        assertEq(g.token, address(dollar));
        assertEq(g.maxPerPayment, 100e6);
        assertEq(g.totalAllowance, 250e6);
        assertEq(g.spent, 0);
        assertEq(g.nonce, 0);
        assertEq(g.epoch, 0);
        assertFalse(g.revoked);
        assertTrue(live);
        assertEq(recipients.length, 2);
        assertEq(recipients[0], SHOP);
        assertEq(recipients[1], SHOP2);
        assertTrue(account.isRecipient(G1, SHOP));
        assertTrue(account.isRecipient(G1, SHOP2));
        assertFalse(account.isRecipient(G1, STRANGER));
        assertEq(account.ownerNonce(), 1, "the owner's nonce is spent");
    }

    function test_grant_needsTheOwnersSignature() public {
        PQAccount.GrantParams memory p = _params(
            G1, agent, _recipients1(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        uint48 dl = _deadline();
        // the agent's key is not the owner's: its expanded key does not hash to the owner's hash
        bytes memory byAgent = _ownerSigFor(agent, "grant", _grantValues(p, dl));
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.grant(p, dl, agent.ex, byAgent);
        // the owner's key with the agent's signature: the signature does not verify
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.grant(p, dl, owner.ex, byAgent);
        // nothing was granted
        (PQAccount.Grant memory g,,) = account.getGrant(G1);
        assertEq(g.operatorKeyHash, bytes32(0));
    }

    function test_grant_signatureCoversEveryField() public {
        PQAccount.GrantParams memory p = _params(
            G1, agent, _recipients2(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("grant", _grantValues(p, dl));
        // one field changed at a time: each is refused, none is granted
        PQAccount.GrantParams memory q = _params(
            G1, agent, _recipients2(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        q.maxPerPayment = 101e6;
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.grant(q, dl, owner.ex, sig);
        q.maxPerPayment = 100e6;
        q.totalAllowance = 251e6;
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.grant(q, dl, owner.ex, sig);
        q.totalAllowance = 250e6;
        q.validUntil += 1;
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.grant(q, dl, owner.ex, sig);
        q.validUntil -= 1;
        q.validAfter += 1;
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.grant(q, dl, owner.ex, sig);
        q.validAfter -= 1;
        q.recipients = new address[](2);
        q.recipients[0] = SHOP2; // the same two shops in the other order
        q.recipients[1] = SHOP;
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.grant(q, dl, owner.ex, sig);
        q.recipients = _recipients2();
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.grant(q, dl + 1, owner.ex, sig);
        // the untouched grant goes through with the same signature
        account.grant(p, dl, owner.ex, sig);
        (PQAccount.Grant memory g,,) = account.getGrant(G1);
        assertEq(g.totalAllowance, 250e6);
    }

    function test_grant_refusesAfterTheSignersDeadline() public {
        PQAccount.GrantParams memory p = _params(
            G1, agent, _recipients1(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        uint48 dl = uint48(block.timestamp + 60);
        bytes memory sig = _ownerSig("grant", _grantValues(p, dl));
        vm.warp(block.timestamp + 61);
        vm.expectRevert(PQAccount.Expired.selector);
        account.grant(p, dl, owner.ex, sig);
    }

    function test_grant_refusesWhatTheContractWillNotHold() public {
        uint48 from = uint48(block.timestamp);
        uint48 until = uint48(block.timestamp + 1 days);
        PQAccount.GrantParams memory p = _params(G1, agent, _recipients1(), 100e6, 250e6, from, until);
        uint48 dl = _deadline();

        p.grantId = bytes32(0);
        vm.expectRevert(PQAccount.GrantExists.selector);
        account.grant(p, dl, "", "");
        p.grantId = G1;

        p.operatorKeyHash = bytes32(0);
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.operatorKeyHash = owner.hash; // the operator key may not be the owner key
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.operatorKeyHash = recovery.hash; // nor the recovery key
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.operatorKeyHash = agent.hash;

        p.token = address(0);
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.token = address(account); // the token may not be the account itself
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.token = address(dollar);

        p.recipients = new address[](0);
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.recipients = new address[](17);
        for (uint256 i = 0; i < 17; i++) {
            p.recipients[i] = address(uint160(0x1000 + i));
        }
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.recipients = _recipients1();

        p.maxPerPayment = 0;
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.maxPerPayment = 251e6; // more per payment than in all
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.maxPerPayment = 100e6;

        p.validUntil = from - 1;
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, "", "");
        p.validUntil = until;

        // an operator key that no one registered
        Key memory stranger = _key(keccak256("an unregistered operator"));
        p.operatorKeyHash = stranger.hash;
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        account.grant(p, dl, "", "");
    }

    function test_grant_refusesBadRecipientsEvenWithAValidSignature() public {
        uint48 from = uint48(block.timestamp);
        uint48 until = uint48(block.timestamp + 1 days);
        uint48 dl = _deadline();
        // a recipient listed twice
        address[] memory twice = new address[](2);
        twice[0] = SHOP;
        twice[1] = SHOP;
        PQAccount.GrantParams memory p = _params(G1, agent, twice, 100e6, 250e6, from, until);
        bytes memory sig = _ownerSig("grant", _grantValues(p, dl));
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, owner.ex, sig);
        // the zero address
        address[] memory zero = new address[](1);
        p = _params(G1, agent, zero, 100e6, 250e6, from, until);
        sig = _ownerSig("grant", _grantValues(p, dl));
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, owner.ex, sig);
        // the account itself
        address[] memory self = new address[](1);
        self[0] = address(account);
        p = _params(G1, agent, self, 100e6, 250e6, from, until);
        sig = _ownerSig("grant", _grantValues(p, dl));
        vm.expectRevert(PQAccount.BadGrant.selector);
        account.grant(p, dl, owner.ex, sig);
        (PQAccount.Grant memory g,,) = account.getGrant(G1);
        assertEq(g.operatorKeyHash, bytes32(0), "a refused grant leaves nothing behind");
    }

    function test_grant_sameIdTwiceIsRefused() public {
        _stdGrant(G1);
        PQAccount.GrantParams memory p = _params(
            G1, agent, _recipients1(), 10e6, 10e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        vm.expectRevert(PQAccount.GrantExists.selector);
        account.grant(p, _deadline(), "", "");
    }

    // ---- a payment inside the grant ----------------------------------------------------------------------------

    function test_pay_insideTheGrant() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        bytes memory sig = _paySigFor(agent, G1, SHOP, 40e6, dl);
        vm.expectEmit(true, true, true, true, address(account));
        emit PQAccount.Paid(G1, address(dollar), SHOP, 40e6, 0, 40e6);
        vm.prank(STRANGER); // anyone may relay it: the signature is the authority
        account.pay(G1, SHOP, 40e6, dl, agent.ex, sig);
        assertEq(_bal(SHOP), 40e6);
        assertEq(_bal(address(account)), FUNDED - 40e6);
        (PQAccount.Grant memory g,, bool live) = account.getGrant(G1);
        assertEq(g.spent, 40e6);
        assertEq(g.nonce, 1);
        assertTrue(live);
    }

    function test_pay_refusesARecipientOutsideTheList() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        bytes memory sig = _paySigFor(agent, G1, STRANGER, 10e6, dl);
        vm.expectRevert(PQAccount.NotRecipient.selector);
        account.pay(G1, STRANGER, 10e6, dl, agent.ex, sig);
        assertEq(_bal(STRANGER), 0);
        assertEq(_bal(address(account)), FUNDED);
    }

    function test_pay_refusesAboveThePerPaymentCapAndZero() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        bytes memory over = _paySigFor(agent, G1, SHOP, 100e6 + 1, dl);
        vm.expectRevert(PQAccount.OverPaymentLimit.selector);
        account.pay(G1, SHOP, 100e6 + 1, dl, agent.ex, over);
        bytes memory zero = _paySigFor(agent, G1, SHOP, 0, dl);
        vm.expectRevert(PQAccount.OverPaymentLimit.selector);
        account.pay(G1, SHOP, 0, dl, agent.ex, zero);
        // exactly the cap is fine
        bytes memory exact = _paySigFor(agent, G1, SHOP, 100e6, dl);
        account.pay(G1, SHOP, 100e6, dl, agent.ex, exact);
        assertEq(_bal(SHOP), 100e6);
    }

    function test_pay_refusesAboveTheTotalAcrossSeveralPayments() public {
        _stdGrant(G1); // 100 at a time, 250 in all
        _pay(G1, SHOP, 100e6);
        _pay(G1, SHOP2, 100e6);
        uint48 dl = _deadline();
        // 50 are left: 51 is refused, however small it is next to the cap
        bytes memory over = _paySigFor(agent, G1, SHOP, 51e6, dl);
        vm.expectRevert(PQAccount.OverAllowance.selector);
        account.pay(G1, SHOP, 51e6, dl, agent.ex, over);
        _pay(G1, SHOP, 50e6);
        bytes memory one = _paySigFor(agent, G1, SHOP, 1, dl);
        vm.expectRevert(PQAccount.OverAllowance.selector);
        account.pay(G1, SHOP, 1, dl, agent.ex, one);
        (PQAccount.Grant memory g,,) = account.getGrant(G1);
        assertEq(g.spent, 250e6);
        assertEq(g.nonce, 3);
        assertEq(_bal(SHOP) + _bal(SHOP2), 250e6);
    }

    function test_pay_refusesBeforeValidAfterAndAfterValidUntil() public {
        uint48 from = uint48(block.timestamp + 1 hours);
        uint48 until = uint48(block.timestamp + 2 hours);
        _grant(_params(G1, agent, _recipients1(), 100e6, 250e6, from, until));
        uint48 dl = uint48(block.timestamp + 1 days);
        bytes memory sig = _paySigFor(agent, G1, SHOP, 10e6, dl);
        (,, bool live) = account.getGrant(G1);
        assertFalse(live, "not live before it begins");
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        vm.warp(from - 1);
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        // the last second of the window is inside it, and the same signature works: a refused payment spent nothing
        vm.warp(until);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        assertEq(_bal(SHOP), 10e6);
        vm.warp(until + 1);
        (,, live) = account.getGrant(G1);
        assertFalse(live, "not live after it ends");
        bytes memory later = _paySigFor(agent, G1, SHOP, 10e6, dl);
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, later);
    }

    function test_pay_refusesAfterTheSignersDeadline() public {
        _stdGrant(G1);
        uint48 dl = uint48(block.timestamp + 60);
        bytes memory sig = _paySigFor(agent, G1, SHOP, 10e6, dl);
        vm.warp(dl); // the deadline's own second is still allowed
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        uint48 dl2 = uint48(block.timestamp + 60);
        bytes memory sig2 = _paySigFor(agent, G1, SHOP, 10e6, dl2);
        vm.warp(dl2 + 1);
        vm.expectRevert(PQAccount.Expired.selector);
        account.pay(G1, SHOP, 10e6, dl2, agent.ex, sig2);
        assertEq(_bal(SHOP), 10e6);
    }

    function test_pay_refusesAReplayedSignature() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        bytes memory sig = _paySigFor(agent, G1, SHOP, 10e6, dl);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        assertEq(_bal(SHOP), 10e6, "paid once");
    }

    function test_pay_refusesAnotherAccountsChainsEpochsOrNoncesSignature() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        string[] memory kv = _payKv(G1, address(dollar), SHOP, 10e6, dl);
        // another account of the same keys
        PQAccount other = PQAccount(factory.create(owner.hash, recovery.hash, RECOVERY_DELAY, keccak256("other")));
        bytes memory forOther = _sign(agent, "-", "pay", block.chainid, address(other), 0, 0, kv);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, forOther);
        // another chain
        bytes memory forChain = _sign(agent, "-", "pay", block.chainid + 1, address(account), 0, 0, kv);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, forChain);
        // another epoch
        bytes memory forEpoch = _sign(agent, "-", "pay", block.chainid, address(account), 1, 0, kv);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, forEpoch);
        // another nonce
        bytes memory forNonce = _sign(agent, "-", "pay", block.chainid, address(account), 0, 1, kv);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, forNonce);
        // and the right one still works
        bytes memory right = _sign(agent, "-", "pay", block.chainid, address(account), 0, 0, kv);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, right);
        assertEq(_bal(SHOP), 10e6);
    }

    function test_pay_signatureCoversTheAmountRecipientDeadlineAndGrant() public {
        _stdGrant(G1);
        bytes32 g2 = keccak256("grant two");
        _grant(_params(g2, agent, _recipients2(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)));
        uint48 dl = _deadline();
        bytes memory sig = _paySigFor(agent, G1, SHOP, 10e6, dl);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 11e6, dl, agent.ex, sig); // another amount
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP2, 10e6, dl, agent.ex, sig); // another recipient
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl + 1, agent.ex, sig); // another deadline
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(g2, SHOP, 10e6, dl, agent.ex, sig); // another grant (same key, same nonce, same token)
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
    }

    function test_pay_refusesTheWrongKeyOrRole() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        string[] memory kv = _payKv(G1, address(dollar), SHOP, 10e6, dl);
        // the owner signs a payment: the grant's key is the agent's, so the owner's key is the wrong key
        bytes memory byOwner = _sign(owner, "-", "pay", block.chainid, address(account), 0, 0, kv);
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.pay(G1, SHOP, 10e6, dl, owner.ex, byOwner);
        // the agent's key, the owner's signature
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, byOwner);
        // the recovery key cannot pay either
        bytes memory byRecovery = _sign(recovery, "-", "pay", block.chainid, address(account), 0, 0, kv);
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.pay(G1, SHOP, 10e6, dl, recovery.ex, byRecovery);
        // the agent signs with another role's context
        bytes memory asOwner = _sign(agent, "owner", "pay", block.chainid, address(account), 0, 0, kv);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, asOwner);
        bytes memory asRecovery = _sign(agent, "recovery", "pay", block.chainid, address(account), 0, 0, kv);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, asRecovery);
        // a signature of the wrong length, or nothing but zeros
        bytes memory good = _sign(agent, "-", "pay", block.chainid, address(account), 0, 0, kv);
        bytes memory cut = new bytes(3308);
        for (uint256 i = 0; i < 3308; i++) {
            cut[i] = good[i];
        }
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, cut);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, new bytes(3309));
        // a key that is not the one the grant holds, by length
        bytes memory shortKey = new bytes(38_111);
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.pay(G1, SHOP, 10e6, dl, shortKey, good);
        assertEq(_bal(SHOP), 0, "nothing moved");
        // a flipped bit in a good signature
        bytes memory flipped = good;
        flipped[100] = bytes1(uint8(flipped[100]) ^ 1);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, flipped);
    }

    function test_pay_aRefusedPaymentSpendsNothing() public {
        uint48 from = uint48(block.timestamp + 100);
        _grant(_params(G1, agent, _recipients1(), 100e6, 250e6, from, uint48(block.timestamp + 1 days)));
        uint48 dl = uint48(block.timestamp + 1 hours);
        bytes memory sig = _paySigFor(agent, G1, SHOP, 10e6, dl);
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        (PQAccount.Grant memory g,,) = account.getGrant(G1);
        assertEq(g.nonce, 0);
        assertEq(g.spent, 0);
        vm.warp(from);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        assertEq(_bal(SHOP), 10e6, "the same signature works once the grant is live");
    }

    function test_pay_refusesWhenTheAccountHoldsTooLittle() public {
        _stdGrant(G1);
        vm.prank(address(account));
        dollar.transfer(address(0x1234), FUNDED - 5e6); // 5 left
        uint48 dl = _deadline();
        bytes memory sig = _paySigFor(agent, G1, SHOP, 10e6, dl);
        vm.expectRevert(PQAccount.TransferFailed.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        (PQAccount.Grant memory g,,) = account.getGrant(G1);
        assertEq(g.spent, 0, "a failed transfer undoes the payment's accounting");
        assertEq(g.nonce, 0);
    }

    function test_pay_anUnknownGrantIsNotLive() public {
        uint48 dl = _deadline();
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, new bytes(3309));
    }

    function test_twoGrantsForOneTokenAddUp() public {
        // the cap is per grant: the owner signs each, and the two add up on chain
        Key memory second = _key(keccak256("a second agent"));
        _register(second);
        _stdGrant(G1); // 250 in all
        bytes32 g2 = keccak256("grant two");
        PQAccount.GrantParams memory p = _params(
            g2, second, _recipients1(), 100e6, 300e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        _grant(p);
        _pay(G1, SHOP, 100e6);
        uint48 dl = _deadline();
        account.pay(g2, SHOP, 100e6, dl, second.ex, _paySigFor(second, g2, SHOP, 100e6, dl));
        assertEq(_bal(SHOP), 200e6);
        // the first agent cannot spend the second grant's allowance, nor the second the first's
        bytes memory cross = _paySigFor(agent, g2, SHOP, 10e6, dl);
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.pay(g2, SHOP, 10e6, dl, agent.ex, cross);
    }

    function test_theOperatorKeyMustBeRegistered() public {
        Key memory second = _key(keccak256("never registered"));
        PQAccount.GrantParams memory p = _params(
            G1, second, _recipients1(), 100e6, 250e6, uint48(block.timestamp), uint48(block.timestamp + 1 days)
        );
        uint48 dl = _deadline();
        bytes memory sig = _ownerSig("grant", _grantValues(p, dl));
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        account.grant(p, dl, owner.ex, sig);
    }
}
