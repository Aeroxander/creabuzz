// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IMLDSA65Verifier} from "./IMLDSA65Verifier.sol";

interface IPQKeyRegistry {
    function isRegistered(bytes32 keyHash) external view returns (bool);
}

/// PQAccount: a token account whose every authority is an ML-DSA-65 (FIPS 204) key. docs/pq-accounts/SPEC.md is the
/// specification; this comment is its summary.
///
/// THREE KEYS, THREE ROLES, NO CLASSICAL KEY ANYWHERE.
///   owner      grants, revokes and re-keys spending authority, withdraws, rotates itself, cancels a recovery, replaces
///              the recovery key (after `recoveryDelay`);
///   operator   one key per grant: pays the grant's token to the grant's recipients within the grant's limits, nothing else;
///   recovery   starts a recovery (a new owner key and a new recovery key after `recoveryDelay`), and nothing else.
/// A key is bound by the hash of its expanded form, and the verifier checks only that form's length. So a key hash is
/// enrolled (at creation, in a grant, a re-key, a rotation, a recovery, a change of recovery key) only if the key
/// registry pinned at creation has derived it on chain from a well-formed FIPS 204 public key (PQKeyRegistry.sol). That
/// excludes bytes that are no key, among them the all-zero "key" anyone can sign for. It does not show that a key was
/// generated honestly or who holds its secret: whoever enrolls a key (the owner, for itself and for each operator; the
/// recovery key, in a recovery) still answers for it.
/// The account stores keccak256 of each public key in the verifier's on-chain form (the 38,112-byte expanded key); a caller
/// supplies the key and a signature, and the account asks the verifier pinned at its creation. msg.sender is never an authority: anyone may relay any call, the relayer
/// pays the gas, and the account never pays a fee (it has no code that receives or sends the chain's native coin).
///
/// WHAT IT CANNOT DO, by having no code for it: arbitrary calls, token approvals, delegatecall, upgrades, modules,
/// EIP-1271 signatures, a fallback, native-coin transfers. The only outward call that moves value is ERC-20 `transfer`.
///
/// SIGNED BYTES (format v2). ML-DSA-65 pure mode over abi.encode(DOMAIN, chainid, this account, epoch, kind, nonce,
/// deadline, fields), with a FIPS 204 context string per role, so a message for one role, account, chain, epoch or
/// nonce verifies for no other, and none is accepted after the deadline its signer chose. v1 messages (no deadline for
/// the owner and recovery keys, another domain and other contexts) verify for no v2 account, and the reverse.
contract PQAccount {
    // ---- constants --------------------------------------------------------------------------------------------------
    bytes32 public constant DOMAIN = keccak256("grift.world/pq-account/v2");
    bytes public constant CTX_OWNER = "grift.world/pq-account/v2/owner";
    bytes public constant CTX_OPERATOR = "grift.world/pq-account/v2/operator";
    bytes public constant CTX_RECOVERY = "grift.world/pq-account/v2/recovery";
    uint256 public constant SIGNATURE_BYTES = 3309;
    uint256 public constant MAX_RECIPIENTS = 16;
    uint64 public constant MIN_RECOVERY_DELAY = 60;
    uint64 public constant MAX_RECOVERY_DELAY = 90 days;

    // kinds of signed message
    uint8 internal constant K_GRANT = 1;
    uint8 internal constant K_REVOKE = 2;
    uint8 internal constant K_REVOKE_ALL = 3;
    uint8 internal constant K_REKEY_GRANT = 4;
    uint8 internal constant K_ROTATE_OWNER = 5;
    uint8 internal constant K_WITHDRAW = 6;
    uint8 internal constant K_CANCEL_RECOVERY = 7;
    uint8 internal constant K_SCHEDULE_RECOVERY_KEY = 8;
    uint8 internal constant K_PAY = 16;
    uint8 internal constant K_INITIATE_RECOVERY = 32;

    // ---- the pinned verifier and the factory (code, not storage: the same for every clone of this implementation) ------
    IMLDSA65Verifier public immutable VERIFIER;
    IPQKeyRegistry public immutable KEYS;
    address public immutable FACTORY;

    // ---- state ------------------------------------------------------------------------------------------------------
    struct Grant {
        bytes32 operatorKeyHash; // keccak256 of the operator's expanded ML-DSA-65 public key
        address token;
        uint48 validAfter; // payments allowed from this second
        uint48 validUntil; // and until this second, inclusive
        uint128 maxPerPayment; // token units
        uint128 totalAllowance; // token units, for the grant's whole life
        uint128 spent; // token units paid under this grant, never above totalAllowance
        uint64 nonce; // the next payment's nonce
        uint32 epoch; // the account's epoch when granted; the grant is dead in any other
        bool revoked;
    }

    struct GrantParams {
        bytes32 grantId;
        bytes32 operatorKeyHash;
        address token;
        address[] recipients;
        uint128 maxPerPayment;
        uint128 totalAllowance;
        uint48 validAfter;
        uint48 validUntil;
    }

    bool private _initialized;
    uint8 private _lock; // 1 while a call is running
    uint32 public epoch; // bumped by revokeAll and by a finalized recovery: every earlier grant is dead
    uint64 public recoveryDelay; // seconds, fixed at creation
    bytes32 public ownerKeyHash;
    bytes32 public recoveryKeyHash;
    uint64 public ownerNonce;
    uint64 public recoveryNonce;

    // a pending recovery (readyAt == 0: none)
    bytes32 public pendingOwnerKeyHash;
    bytes32 public pendingRecoveryKeyHash;
    uint64 public recoveryReadyAt;
    // a pending change of the recovery key, scheduled by the owner (readyAt == 0: none)
    bytes32 public scheduledRecoveryKeyHash;
    uint64 public recoveryKeyChangeReadyAt;

    mapping(bytes32 => Grant) private _grants;
    mapping(bytes32 => address[]) private _recipients;
    mapping(bytes32 => mapping(address => bool)) public isRecipient;

    // ---- events -----------------------------------------------------------------------------------------------------
    event Created(bytes32 ownerKeyHash, bytes32 recoveryKeyHash, uint64 recoveryDelay, address verifier);
    event Granted(bytes32 indexed grantId, GrantParams params, uint32 epoch);
    event Revoked(bytes32 indexed grantId);
    event RevokedAll(uint32 newEpoch);
    event GrantRekeyed(bytes32 indexed grantId, bytes32 oldOperatorKeyHash, bytes32 newOperatorKeyHash);
    event OwnerRotated(bytes32 oldOwnerKeyHash, bytes32 newOwnerKeyHash);
    event Paid(bytes32 indexed grantId, address indexed token, address indexed to, uint256 amount, uint64 nonce, uint128 spent);
    event Withdrawn(address indexed token, address indexed to, uint256 amount);
    event RecoveryInitiated(bytes32 newOwnerKeyHash, bytes32 newRecoveryKeyHash, uint64 readyAt);
    event RecoveryCancelled();
    event Recovered(bytes32 newOwnerKeyHash, bytes32 newRecoveryKeyHash, uint32 newEpoch);
    event RecoveryKeyChangeScheduled(bytes32 newRecoveryKeyHash, uint64 readyAt);
    event RecoveryKeyChanged(bytes32 newRecoveryKeyHash);

    // ---- errors -----------------------------------------------------------------------------------------------------
    error NotFactory();
    error AlreadyInitialized();
    error BadConfig();
    error Reentered();
    error WrongKey();
    error BadSignature();
    error Expired();
    error GrantExists();
    error BadGrant();
    error GrantNotLive();
    error NotRecipient();
    error OverPaymentLimit();
    error OverAllowance();
    error TransferFailed();
    error RecoveryPending();
    error NothingPending();
    error TooEarly();
    error RecoveryKeyChangeDue();
    error KeyNotRegistered();

    modifier locked() {
        if (_lock == 1) revert Reentered();
        _lock = 1;
        _;
        _lock = 0;
    }

    /// The implementation is deployed by the factory, which is then the only address that can initialize a clone, and
    /// does so in the transaction that creates it. The implementation itself is never initialized: it has no keys.
    constructor(IMLDSA65Verifier verifier, IPQKeyRegistry keys) {
        if (address(verifier).code.length == 0 || address(keys).code.length == 0) revert BadConfig();
        VERIFIER = verifier;
        KEYS = keys;
        FACTORY = msg.sender;
        _initialized = true;
    }

    function initialize(bytes32 ownerKeyHash_, bytes32 recoveryKeyHash_, uint64 recoveryDelay_) external {
        if (msg.sender != FACTORY) revert NotFactory();
        if (_initialized) revert AlreadyInitialized();
        if (ownerKeyHash_ == bytes32(0) || recoveryKeyHash_ == bytes32(0) || ownerKeyHash_ == recoveryKeyHash_) revert BadConfig();
        if (recoveryDelay_ < MIN_RECOVERY_DELAY || recoveryDelay_ > MAX_RECOVERY_DELAY) revert BadConfig();
        _requireRegistered(ownerKeyHash_);
        _requireRegistered(recoveryKeyHash_);
        _initialized = true;
        ownerKeyHash = ownerKeyHash_;
        recoveryKeyHash = recoveryKeyHash_;
        recoveryDelay = recoveryDelay_;
        emit Created(ownerKeyHash_, recoveryKeyHash_, recoveryDelay_, address(VERIFIER));
    }

    // ================================================================================================================
    // THE OPERATOR: one thing, a payment under its grant
    // ================================================================================================================

    /// Pay `amount` of the grant's token to `to`. The operator signs payMessage(grantId, to, amount, deadline) with the
    /// grant's current nonce. A call that reverts changes nothing: the nonce is unspent and the same signature may be
    /// relayed again until its deadline. The same holds for every owner and recovery authorization below.
    function pay(bytes32 grantId, address to, uint128 amount, uint48 deadline, bytes calldata operatorKey, bytes calldata signature) external locked {
        Grant storage g = _grants[grantId];
        if (g.operatorKeyHash == bytes32(0) || g.revoked || g.epoch != epoch) revert GrantNotLive();
        if (block.timestamp < g.validAfter || block.timestamp > g.validUntil) revert GrantNotLive();
        if (block.timestamp > deadline) revert Expired();
        if (!isRecipient[grantId][to]) revert NotRecipient();
        if (amount == 0 || amount > g.maxPerPayment) revert OverPaymentLimit();
        if (amount > g.totalAllowance - g.spent) revert OverAllowance();
        uint64 nonce = g.nonce;
        address token = g.token;
        _verify(g.operatorKeyHash, operatorKey, _payMessage(grantId, token, to, amount, nonce, deadline), CTX_OPERATOR, signature);
        g.spent += amount;
        g.nonce = nonce + 1;
        emit Paid(grantId, token, to, amount, nonce, g.spent);
        _transferExact(token, to, amount);
    }

    // ================================================================================================================
    // THE OWNER
    // ================================================================================================================

    /// Give an operator key a mandate. The cap is per grant: two grants for one token add up, and the owner signs each.
    function grant(GrantParams calldata p, uint48 deadline, bytes calldata ownerKey, bytes calldata signature) external locked {
        if (p.grantId == bytes32(0) || _grants[p.grantId].operatorKeyHash != bytes32(0)) revert GrantExists();
        uint256 n = p.recipients.length;
        if (p.operatorKeyHash == bytes32(0) || p.operatorKeyHash == ownerKeyHash || p.operatorKeyHash == recoveryKeyHash) revert BadGrant();
        if (p.token == address(0) || p.token == address(this) || n == 0 || n > MAX_RECIPIENTS) revert BadGrant();
        if (p.maxPerPayment == 0 || p.maxPerPayment > p.totalAllowance || p.validUntil < p.validAfter) revert BadGrant();
        _requireRegistered(p.operatorKeyHash);
        _owner(K_GRANT, abi.encode(p), deadline, ownerKey, signature);
        _grants[p.grantId] = Grant({
            operatorKeyHash: p.operatorKeyHash,
            token: p.token,
            validAfter: p.validAfter,
            validUntil: p.validUntil,
            maxPerPayment: p.maxPerPayment,
            totalAllowance: p.totalAllowance,
            spent: 0,
            nonce: 0,
            epoch: epoch,
            revoked: false
        });
        for (uint256 i = 0; i < n; i++) {
            address r = p.recipients[i];
            if (r == address(0) || r == address(this) || isRecipient[p.grantId][r]) revert BadGrant();
            isRecipient[p.grantId][r] = true;
            _recipients[p.grantId].push(r);
        }
        emit Granted(p.grantId, p, epoch);
    }

    /// End one grant, for good.
    function revoke(bytes32 grantId, uint48 deadline, bytes calldata ownerKey, bytes calldata signature) external locked {
        Grant storage g = _grants[grantId];
        if (g.operatorKeyHash == bytes32(0) || g.revoked) revert GrantNotLive();
        _owner(K_REVOKE, abi.encode(grantId), deadline, ownerKey, signature);
        g.revoked = true;
        emit Revoked(grantId);
    }

    /// End every grant at once.
    function revokeAll(uint48 deadline, bytes calldata ownerKey, bytes calldata signature) external locked {
        _owner(K_REVOKE_ALL, "", deadline, ownerKey, signature);
        epoch += 1;
        emit RevokedAll(epoch);
    }

    /// Replace a live grant's operator key. Limits, recipients, what was spent and the nonce all carry over, so
    /// rotation never refreshes a budget; nothing the old key signed verifies again.
    function rekeyGrant(bytes32 grantId, bytes32 newOperatorKeyHash, uint48 deadline, bytes calldata ownerKey, bytes calldata signature) external locked {
        Grant storage g = _grants[grantId];
        if (g.operatorKeyHash == bytes32(0) || g.revoked || g.epoch != epoch) revert GrantNotLive();
        if (newOperatorKeyHash == bytes32(0) || newOperatorKeyHash == g.operatorKeyHash || newOperatorKeyHash == ownerKeyHash || newOperatorKeyHash == recoveryKeyHash) revert BadGrant();
        _requireRegistered(newOperatorKeyHash);
        _owner(K_REKEY_GRANT, abi.encode(grantId, newOperatorKeyHash), deadline, ownerKey, signature);
        emit GrantRekeyed(grantId, g.operatorKeyHash, newOperatorKeyHash);
        g.operatorKeyHash = newOperatorKeyHash;
    }

    /// Replace the owner key. Grants stay as they are.
    function rotateOwner(bytes32 newOwnerKeyHash, uint48 deadline, bytes calldata ownerKey, bytes calldata signature) external locked {
        if (newOwnerKeyHash == bytes32(0) || newOwnerKeyHash == ownerKeyHash || newOwnerKeyHash == recoveryKeyHash || newOwnerKeyHash == scheduledRecoveryKeyHash) revert BadConfig();
        _requireRegistered(newOwnerKeyHash);
        _owner(K_ROTATE_OWNER, abi.encode(newOwnerKeyHash), deadline, ownerKey, signature);
        emit OwnerRotated(ownerKeyHash, newOwnerKeyHash);
        ownerKeyHash = newOwnerKeyHash;
    }

    /// Take tokens out. The owner's only way to move value, and not bounded by any grant.
    function withdraw(address token, address to, uint256 amount, uint48 deadline, bytes calldata ownerKey, bytes calldata signature) external locked {
        if (to == address(0) || to == address(this) || amount == 0) revert BadConfig();
        _owner(K_WITHDRAW, abi.encode(token, to, amount), deadline, ownerKey, signature);
        emit Withdrawn(token, to, amount);
        _transferExact(token, to, amount);
    }

    /// Stop a pending recovery (the answer to a stolen recovery key).
    function cancelRecovery(uint48 deadline, bytes calldata ownerKey, bytes calldata signature) external locked {
        if (recoveryReadyAt == 0) revert NothingPending();
        _owner(K_CANCEL_RECOVERY, "", deadline, ownerKey, signature);
        _clearRecovery();
        emit RecoveryCancelled();
    }

    /// Schedule a new recovery key. It takes effect after `recoveryDelay`, and the recovery key being replaced has no say:
    /// this is how the owner removes a stolen recovery key. (A stolen OWNER key can do this too, but it can also
    /// withdraw everything at once, so a veto here would protect nothing and would let a thief keep a stolen recovery key.)
    function scheduleRecoveryKey(bytes32 newRecoveryKeyHash, uint48 deadline, bytes calldata ownerKey, bytes calldata signature) external locked {
        if (newRecoveryKeyHash == bytes32(0) || newRecoveryKeyHash == ownerKeyHash || newRecoveryKeyHash == recoveryKeyHash) revert BadConfig();
        _requireRegistered(newRecoveryKeyHash);
        _owner(K_SCHEDULE_RECOVERY_KEY, abi.encode(newRecoveryKeyHash), deadline, ownerKey, signature);
        scheduledRecoveryKeyHash = newRecoveryKeyHash;
        recoveryKeyChangeReadyAt = uint64(block.timestamp) + recoveryDelay;
        emit RecoveryKeyChangeScheduled(newRecoveryKeyHash, recoveryKeyChangeReadyAt);
    }

    /// Anyone, once the delay has passed. A recovery still pending from the old recovery key is dropped.
    function finalizeRecoveryKey() external locked {
        if (recoveryKeyChangeReadyAt == 0) revert NothingPending();
        if (block.timestamp < recoveryKeyChangeReadyAt) revert TooEarly();
        if (scheduledRecoveryKeyHash == ownerKeyHash) revert BadConfig();
        recoveryKeyHash = scheduledRecoveryKeyHash;
        scheduledRecoveryKeyHash = bytes32(0);
        recoveryKeyChangeReadyAt = 0;
        // a recovery the replaced key started dies with that key
        _clearRecovery();
        emit RecoveryKeyChanged(recoveryKeyHash);
    }

    // ================================================================================================================
    // THE RECOVERY KEY
    // ================================================================================================================

    /// Start a recovery: after `recoveryDelay`, anyone may finalize it, and the account then answers to the new owner
    /// key and the new recovery key, with every earlier grant dead. One at a time.
    function initiateRecovery(bytes32 newOwnerKeyHash, bytes32 newRecoveryKeyHash, uint48 deadline, bytes calldata recoveryKey, bytes calldata signature) external locked {
        if (recoveryReadyAt != 0) revert RecoveryPending();
        if (newOwnerKeyHash == bytes32(0) || newRecoveryKeyHash == bytes32(0) || newOwnerKeyHash == newRecoveryKeyHash) revert BadConfig();
        _requireRegistered(newOwnerKeyHash);
        _requireRegistered(newRecoveryKeyHash);
        if (block.timestamp > deadline) revert Expired();
        _verify(recoveryKeyHash, recoveryKey, _message(K_INITIATE_RECOVERY, recoveryNonce, deadline, abi.encode(newOwnerKeyHash, newRecoveryKeyHash)), CTX_RECOVERY, signature);
        recoveryNonce += 1;
        pendingOwnerKeyHash = newOwnerKeyHash;
        pendingRecoveryKeyHash = newRecoveryKeyHash;
        recoveryReadyAt = uint64(block.timestamp) + recoveryDelay;
        emit RecoveryInitiated(newOwnerKeyHash, newRecoveryKeyHash, recoveryReadyAt);
    }

    /// Anyone, once the delay has passed and the owner has not cancelled.
    function finalizeRecovery() external locked {
        if (recoveryReadyAt == 0) revert NothingPending();
        if (block.timestamp < recoveryReadyAt) revert TooEarly();
        // a change of recovery key that is already due goes first (finalizeRecoveryKey), and takes this recovery with it:
        // an owner who has scheduled a new recovery key wins a tie against the key being replaced
        if (recoveryKeyChangeReadyAt != 0 && block.timestamp >= recoveryKeyChangeReadyAt) revert RecoveryKeyChangeDue();
        ownerKeyHash = pendingOwnerKeyHash;
        recoveryKeyHash = pendingRecoveryKeyHash;
        epoch += 1;
        _clearRecovery();
        // a change of recovery key the old owner scheduled dies with the old owner
        scheduledRecoveryKeyHash = bytes32(0);
        recoveryKeyChangeReadyAt = 0;
        emit Recovered(ownerKeyHash, recoveryKeyHash, epoch);
    }

    // ================================================================================================================
    // VIEWS: the state, and the exact bytes each role signs now
    // ================================================================================================================

    function getGrant(bytes32 grantId) external view returns (Grant memory g, address[] memory recipients, bool live) {
        g = _grants[grantId];
        recipients = _recipients[grantId];
        live = g.operatorKeyHash != bytes32(0) && !g.revoked && g.epoch == epoch && block.timestamp >= g.validAfter && block.timestamp <= g.validUntil;
    }

    function payMessage(bytes32 grantId, address to, uint128 amount, uint48 deadline) external view returns (bytes memory) {
        Grant storage g = _grants[grantId];
        return _payMessage(grantId, g.token, to, amount, g.nonce, deadline);
    }

    function ownerMessage(uint8 kind, uint48 deadline, bytes calldata fields) external view returns (bytes memory) {
        return _message(kind, ownerNonce, deadline, fields);
    }

    function recoveryMessage(uint8 kind, uint48 deadline, bytes calldata fields) external view returns (bytes memory) {
        return _message(kind, recoveryNonce, deadline, fields);
    }

    // ================================================================================================================
    // internals
    // ================================================================================================================

    /// Every signed message has one shape: the domain, where it is valid, what it is, its nonce, the last second it may
    /// be used, and its fields.
    function _message(uint8 kind, uint64 nonce, uint48 deadline, bytes memory fields) internal view returns (bytes memory) {
        return abi.encode(DOMAIN, block.chainid, address(this), epoch, kind, nonce, deadline, fields);
    }

    function _payMessage(bytes32 grantId, address token, address to, uint128 amount, uint64 nonce, uint48 deadline) internal view returns (bytes memory) {
        return _message(K_PAY, nonce, deadline, abi.encode(grantId, token, to, amount));
    }

    /// One owner authorization: not past its deadline, signed by the owner key over this kind, these fields, the
    /// owner's current nonce and that deadline. The nonce is then spent.
    function _owner(uint8 kind, bytes memory fields, uint48 deadline, bytes calldata ownerKey, bytes calldata signature) internal {
        if (block.timestamp > deadline) revert Expired();
        _verify(ownerKeyHash, ownerKey, _message(kind, ownerNonce, deadline, fields), CTX_OWNER, signature);
        ownerNonce += 1;
    }

    function _requireRegistered(bytes32 keyHash) internal view {
        if (!KEYS.isRegistered(keyHash)) revert KeyNotRegistered();
    }

    function _clearRecovery() internal {
        pendingOwnerKeyHash = bytes32(0);
        pendingRecoveryKeyHash = bytes32(0);
        recoveryReadyAt = 0;
    }

    /// The key must be the one whose hash the account holds, and the pinned verifier must answer exactly `true`.
    function _verify(bytes32 keyHash, bytes calldata key, bytes memory message, bytes memory ctx, bytes calldata signature) internal view {
        if (keccak256(key) != keyHash) revert WrongKey();
        if (signature.length != SIGNATURE_BYTES) revert BadSignature();
        (bool ok, bytes memory ret) = address(VERIFIER).staticcall(abi.encodeCall(IMLDSA65Verifier.verify, (key, message, signature, ctx)));
        if (!ok || ret.length != 32 || uint256(bytes32(ret)) != 1) revert BadSignature();
    }

    /// ERC-20 `transfer`, accepted only if the call succeeds, returns nothing or true, and this account's balance falls
    /// by exactly `amount`. Tokens that take a fee, rebase or lie about balances are not supported and revert here.
    function _transferExact(address token, address to, uint256 amount) internal {
        if (token.code.length == 0) revert TransferFailed();
        uint256 before = _balance(token);
        (bool ok, bytes memory ret) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!ok || (ret.length != 0 && (ret.length != 32 || uint256(bytes32(ret)) != 1))) revert TransferFailed();
        uint256 afterBal = _balance(token);
        if (before < afterBal || before - afterBal != amount) revert TransferFailed();
    }

    function _balance(address token) internal view returns (uint256) {
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
        if (!ok || ret.length != 32) revert TransferFailed();
        return uint256(bytes32(ret));
    }
}
