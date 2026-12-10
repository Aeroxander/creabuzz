// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PqBase} from "./PqBase.sol";
import {PQAccount} from "../src/PQAccount.sol";

/// Recovery: the recovery key starts it, the owner can stop it, and after its delay anyone finishes it.
contract RecoveryTest is PqBase {
    bytes32 internal constant G1 = keccak256("grant one");
    Key internal newOwner;
    Key internal newRecovery;

    function setUp() public override {
        super.setUp();
        newOwner = _key(keccak256("the new owner"));
        newRecovery = _key(keccak256("the new recovery key"));
        _register(newOwner);
        _register(newRecovery);
    }

    function _initiateKv(uint48 dl, bytes32 ownerHash, bytes32 recoveryHash) internal pure returns (string[] memory) {
        return _plus(_plus(_d(dl), "newOwnerKeyHash", _b(ownerHash)), "newRecoveryKeyHash", _b(recoveryHash));
    }

    function _recoverySig(Key memory who, uint48 dl, bytes32 ownerHash, bytes32 recoveryHash)
        internal
        returns (bytes memory)
    {
        return _sign(
            who, "-", "initiateRecovery", block.chainid, address(account), account.epoch(), account.recoveryNonce(),
            _initiateKv(dl, ownerHash, recoveryHash)
        );
    }

    function _initiate() internal {
        uint48 dl = _deadline();
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, recovery.ex, _recoverySig(recovery, dl, newOwner.hash, newRecovery.hash));
    }

    function _cancelSig(uint48 dl) internal returns (bytes memory) {
        return _ownerSig("cancelRecovery", _d(dl));
    }

    // ---- initiating --------------------------------------------------------------------------------------------

    function test_initiate_byTheRecoveryKeyOnly() public {
        uint48 dl = _deadline();
        bytes memory sig = _recoverySig(recovery, dl, newOwner.hash, newRecovery.hash);
        vm.expectEmit(false, false, false, true, address(account));
        emit PQAccount.RecoveryInitiated(newOwner.hash, newRecovery.hash, uint64(block.timestamp + RECOVERY_DELAY));
        vm.prank(STRANGER); // anyone may relay it
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, recovery.ex, sig);
        assertEq(account.recoveryReadyAt(), block.timestamp + RECOVERY_DELAY);
        assertEq(account.pendingOwnerKeyHash(), newOwner.hash);
        assertEq(account.pendingRecoveryKeyHash(), newRecovery.hash);
        assertEq(account.recoveryNonce(), 1);
        assertEq(account.ownerKeyHash(), owner.hash, "nothing changes until it is finalized");
    }

    function test_initiate_refusesAnyOtherKeyAndRole() public {
        uint48 dl = _deadline();
        // the owner's key, the agent's key
        bytes memory byOwner = _recoverySig(owner, dl, newOwner.hash, newRecovery.hash);
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, owner.ex, byOwner);
        bytes memory byAgent = _recoverySig(agent, dl, newOwner.hash, newRecovery.hash);
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, agent.ex, byAgent);
        // the recovery key with the owner's signature
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, recovery.ex, byOwner);
        // the recovery key signing in the owner's context
        bytes memory wrongRole = _sign(recovery, "owner", "initiateRecovery", block.chainid, address(account), 0, 0, _initiateKv(dl, newOwner.hash, newRecovery.hash));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, recovery.ex, wrongRole);
        assertEq(account.recoveryReadyAt(), 0);
    }

    function test_initiate_signatureCoversTheNewKeysAndTheDeadline() public {
        uint48 dl = _deadline();
        bytes memory sig = _recoverySig(recovery, dl, newOwner.hash, newRecovery.hash);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.initiateRecovery(newRecovery.hash, newOwner.hash, dl, recovery.ex, sig);
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl + 1, recovery.ex, sig);
        uint48 short = uint48(block.timestamp + 10);
        bytes memory late = _recoverySig(recovery, short, newOwner.hash, newRecovery.hash);
        vm.warp(short + 1);
        vm.expectRevert(PQAccount.Expired.selector);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, short, recovery.ex, late);
    }

    function test_initiate_theNewKeysMustBeRegisteredDistinctAndNonZero() public {
        Key memory stranger = _key(keccak256("unregistered"));
        uint48 dl = _deadline();
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        account.initiateRecovery(stranger.hash, newRecovery.hash, dl, "", "");
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        account.initiateRecovery(newOwner.hash, stranger.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.initiateRecovery(newOwner.hash, newOwner.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.initiateRecovery(bytes32(0), newRecovery.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.initiateRecovery(newOwner.hash, bytes32(0), dl, "", "");
    }

    function test_initiate_aPendingRecoveryBlocksASecond() public {
        _initiate();
        uint48 dl = _deadline();
        bytes memory sig = _recoverySig(recovery, dl, newOwner.hash, newRecovery.hash);
        vm.expectRevert(PQAccount.RecoveryPending.selector);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, recovery.ex, sig);
    }

    function test_initiate_aReplayedSignatureIsRefused() public {
        uint48 dl = _deadline();
        bytes memory sig = _recoverySig(recovery, dl, newOwner.hash, newRecovery.hash);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, recovery.ex, sig);
        uint48 cancelDl = _deadline();
        account.cancelRecovery(cancelDl, owner.ex, _cancelSig(cancelDl));
        vm.expectRevert(PQAccount.BadSignature.selector);
        account.initiateRecovery(newOwner.hash, newRecovery.hash, dl, recovery.ex, sig);
    }

    function test_theRecoveryKeyCannotSpendOrChangeAnythingElse() public {
        _stdGrant(G1);
        uint48 dl = _deadline();
        bytes memory w = _ownerSigFor(recovery, "withdraw", _plus(_plus(_plus(_d(dl), "token", _a(address(dollar))), "to", _a(FOUNDER)), "amount", _u(1)));
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.withdraw(address(dollar), FOUNDER, 1, dl, recovery.ex, w);
        bytes memory ra = _ownerSigFor(recovery, "revokeAll", _d(dl));
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.revokeAll(dl, recovery.ex, ra);
        assertEq(_bal(FOUNDER), 0);
    }

    // ---- finalizing and cancelling -----------------------------------------------------------------------------

    function test_finalize_refusedBeforeTheDelay() public {
        _initiate();
        vm.expectRevert(PQAccount.TooEarly.selector);
        account.finalizeRecovery();
        vm.warp(block.timestamp + RECOVERY_DELAY - 1);
        vm.expectRevert(PQAccount.TooEarly.selector);
        account.finalizeRecovery();
    }

    function test_finalize_withNothingPending() public {
        vm.expectRevert(PQAccount.NothingPending.selector);
        account.finalizeRecovery();
    }

    function test_finalize_afterTheDelayByAnyoneRaisesTheEpochAndKillsEveryGrant() public {
        _stdGrant(G1);
        bytes32 g2 = keccak256("grant two");
        _stdGrant(g2);
        _pay(G1, SHOP, 10e6);
        _initiate();
        vm.warp(block.timestamp + RECOVERY_DELAY);
        vm.expectEmit(false, false, false, true, address(account));
        emit PQAccount.Recovered(newOwner.hash, newRecovery.hash, 1);
        vm.prank(STRANGER);
        account.finalizeRecovery();
        assertEq(account.ownerKeyHash(), newOwner.hash);
        assertEq(account.recoveryKeyHash(), newRecovery.hash);
        assertEq(account.epoch(), 1);
        assertEq(account.recoveryReadyAt(), 0);
        assertEq(account.pendingOwnerKeyHash(), bytes32(0));
        // every earlier grant is dead, the agent's payments are refused
        (,, bool live1) = account.getGrant(G1);
        (,, bool live2) = account.getGrant(g2);
        assertFalse(live1);
        assertFalse(live2);
        uint48 dl = _deadline();
        bytes memory sig = _sign(agent, "-", "pay", block.chainid, address(account), 1, 1, _payKv(G1, address(dollar), SHOP, 10e6, dl));
        vm.expectRevert(PQAccount.GrantNotLive.selector);
        account.pay(G1, SHOP, 10e6, dl, agent.ex, sig);
        // the old owner and the old recovery key are nothing now
        bytes memory byOld = _sign(owner, "-", "revokeAll", block.chainid, address(account), 1, 1, _d(dl));
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.revokeAll(dl, owner.ex, byOld);
        // the new owner acts, and can withdraw what is left
        bytes memory byNew = _sign(newOwner, "-", "withdraw", block.chainid, address(account), 1, account.ownerNonce(), _plus(_plus(_plus(_d(dl), "token", _a(address(dollar))), "to", _a(FOUNDER)), "amount", _u(500e6)));
        account.withdraw(address(dollar), FOUNDER, 500e6, dl, newOwner.ex, byNew);
        assertEq(_bal(FOUNDER), 500e6);
    }

    function test_finalize_finishesAtTheLastSecondOfTheDelayNotBefore() public {
        _initiate();
        uint256 ready = account.recoveryReadyAt();
        vm.warp(ready - 1);
        vm.expectRevert(PQAccount.TooEarly.selector);
        account.finalizeRecovery();
        vm.warp(ready);
        account.finalizeRecovery();
        assertEq(account.epoch(), 1);
    }

    function test_cancel_theOwnerStopsARecovery() public {
        _initiate();
        uint48 dl = _deadline();
        bytes memory sig = _cancelSig(dl);
        vm.expectEmit(false, false, false, false, address(account));
        emit PQAccount.RecoveryCancelled();
        account.cancelRecovery(dl, owner.ex, sig);
        assertEq(account.recoveryReadyAt(), 0);
        assertEq(account.pendingOwnerKeyHash(), bytes32(0));
        vm.warp(block.timestamp + RECOVERY_DELAY + 1);
        vm.expectRevert(PQAccount.NothingPending.selector);
        account.finalizeRecovery();
        assertEq(account.ownerKeyHash(), owner.hash);
        assertEq(account.epoch(), 0, "no grant was killed");
        // the recovery key may start another one: the nonce moved on
        _initiate();
        assertEq(account.recoveryNonce(), 2);
    }

    function test_cancel_needsTheOwnerAndSomethingPending() public {
        uint48 dl = _deadline();
        bytes memory sig = _cancelSig(dl);
        vm.expectRevert(PQAccount.NothingPending.selector);
        account.cancelRecovery(dl, owner.ex, sig);
        _initiate();
        // the recovery key cannot cancel what it started, nor can the agent
        bytes memory byRecovery = _ownerSigFor(recovery, "cancelRecovery", _d(dl));
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.cancelRecovery(dl, recovery.ex, byRecovery);
        bytes memory byAgent = _ownerSigFor(agent, "cancelRecovery", _d(dl));
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.cancelRecovery(dl, agent.ex, byAgent);
        assertTrue(account.recoveryReadyAt() != 0);
    }

    // ---- replacing the recovery key ----------------------------------------------------------------------------

    function _scheduleSig(uint48 dl, bytes32 hash_) internal returns (bytes memory) {
        return _ownerSig("scheduleRecoveryKey", _plus(_d(dl), "newRecoveryKeyHash", _b(hash_)));
    }

    function test_scheduleRecoveryKey_takesEffectAfterTheDelayByAnyone() public {
        uint48 dl = _deadline();
        vm.expectEmit(false, false, false, true, address(account));
        emit PQAccount.RecoveryKeyChangeScheduled(newRecovery.hash, uint64(block.timestamp + RECOVERY_DELAY));
        account.scheduleRecoveryKey(newRecovery.hash, dl, owner.ex, _scheduleSig(dl, newRecovery.hash));
        assertEq(account.scheduledRecoveryKeyHash(), newRecovery.hash);
        assertEq(account.recoveryKeyHash(), recovery.hash, "not yet");
        vm.expectRevert(PQAccount.TooEarly.selector);
        account.finalizeRecoveryKey();
        vm.warp(block.timestamp + RECOVERY_DELAY);
        vm.expectEmit(false, false, false, true, address(account));
        emit PQAccount.RecoveryKeyChanged(newRecovery.hash);
        vm.prank(STRANGER);
        account.finalizeRecoveryKey();
        assertEq(account.recoveryKeyHash(), newRecovery.hash);
        assertEq(account.scheduledRecoveryKeyHash(), bytes32(0));
        assertEq(account.recoveryKeyChangeReadyAt(), 0);
        // the replaced key has no say any more
        uint48 dl2 = _deadline();
        bytes memory old = _recoverySig(recovery, dl2, newOwner.hash, recovery.hash);
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.initiateRecovery(newOwner.hash, recovery.hash, dl2, recovery.ex, old);
        // and the new one starts a recovery
        bytes memory fresh = _recoverySig(newRecovery, dl2, newOwner.hash, recovery.hash);
        account.initiateRecovery(newOwner.hash, recovery.hash, dl2, newRecovery.ex, fresh);
        assertTrue(account.recoveryReadyAt() != 0);
    }

    function test_scheduleRecoveryKey_refusalsAndNothingPending() public {
        uint48 dl = _deadline();
        vm.expectRevert(PQAccount.NothingPending.selector);
        account.finalizeRecoveryKey();
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.scheduleRecoveryKey(bytes32(0), dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.scheduleRecoveryKey(owner.hash, dl, "", "");
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.scheduleRecoveryKey(recovery.hash, dl, "", "");
        Key memory stranger = _key(keccak256("unregistered"));
        vm.expectRevert(PQAccount.KeyNotRegistered.selector);
        account.scheduleRecoveryKey(stranger.hash, dl, "", "");
        // only the owner schedules
        bytes memory byRecovery = _ownerSigFor(recovery, "scheduleRecoveryKey", _plus(_d(dl), "newRecoveryKeyHash", _b(newRecovery.hash)));
        vm.expectRevert(PQAccount.WrongKey.selector);
        account.scheduleRecoveryKey(newRecovery.hash, dl, recovery.ex, byRecovery);
    }

    function test_recoveryKeyChange_dropsARecoveryTheOldKeyStarted() public {
        _initiate(); // started by the key about to be replaced
        uint48 dl = _deadline();
        account.scheduleRecoveryKey(newRecovery.hash, dl, owner.ex, _scheduleSig(dl, newRecovery.hash));
        vm.warp(block.timestamp + RECOVERY_DELAY);
        // both are due: the recovery key change goes first, and the finished recovery is refused
        vm.expectRevert(PQAccount.RecoveryKeyChangeDue.selector);
        account.finalizeRecovery();
        account.finalizeRecoveryKey();
        assertEq(account.recoveryReadyAt(), 0, "the old key's recovery died with it");
        vm.expectRevert(PQAccount.NothingPending.selector);
        account.finalizeRecovery();
        assertEq(account.ownerKeyHash(), owner.hash);
    }

    function test_recovery_dropsAKeyChangeTheOldOwnerScheduled() public {
        uint48 dl = _deadline();
        account.scheduleRecoveryKey(newRecovery.hash, dl, owner.ex, _scheduleSig(dl, newRecovery.hash));
        _initiate();
        // the recovery finishes before the key change is due (a longer delay would reverse this)
        vm.warp(block.timestamp + RECOVERY_DELAY - 1);
        assertTrue(block.timestamp < account.recoveryKeyChangeReadyAt());
        vm.warp(account.recoveryReadyAt());
        // both land in the same second: the key change is due, so it goes first
        vm.expectRevert(PQAccount.RecoveryKeyChangeDue.selector);
        account.finalizeRecovery();
    }

    function test_recovery_aKeyChangeScheduledAfterTheRecoveryDiesWithTheOldOwner() public {
        _initiate();
        vm.warp(block.timestamp + 10);
        uint48 dl = _deadline();
        account.scheduleRecoveryKey(newRecovery.hash, dl, owner.ex, _scheduleSig(dl, newRecovery.hash));
        // the recovery is ready first; it finishes and clears what the old owner scheduled
        vm.warp(account.recoveryReadyAt());
        account.finalizeRecovery();
        assertEq(account.scheduledRecoveryKeyHash(), bytes32(0));
        assertEq(account.recoveryKeyChangeReadyAt(), 0);
        vm.expectRevert(PQAccount.NothingPending.selector);
        account.finalizeRecoveryKey();
    }

    function test_theOwnerKeyCannotBecomeTheScheduledRecoveryKey() public {
        // a key scheduled as the next recovery key cannot be made the owner meanwhile
        uint48 dl = _deadline();
        account.scheduleRecoveryKey(newRecovery.hash, dl, owner.ex, _scheduleSig(dl, newRecovery.hash));
        uint48 dl2 = _deadline();
        vm.expectRevert(PQAccount.BadConfig.selector);
        account.rotateOwner(newRecovery.hash, dl2, "", "");
    }
}
