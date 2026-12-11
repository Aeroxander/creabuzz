// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {BLS12381} from "./BLS12381.sol";

/// @notice ERC-20 surface used for stakes.
interface IStakeToken {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @notice The one paywall view the bond needs.
interface IPaywallAccess {
    function accessCount(bytes32 contentId) external view returns (uint64);
}

/// @title OperatorBond
/// @notice Registry of Creabuzz key server operators, each bonded with a stake
/// that anyone can take by proving the operator released a post key before
/// anyone paid for the post.
/// @dev Early-release proof: a Seal user secret key for post `contentId` is
/// `usk = s·H(id)` with `id = DST_ID ‖ namespace ‖ contentId`, and the operator
/// registered `mpk = s·g2`. If `e(usk, g2) == e(H(id), mpk)` and the paywall
/// says nobody has access to `contentId`, the operator released a key it must
/// not have released. Only a key holder can produce `usk`, so the proof cannot
/// be forged against an honest operator.
///
/// What it does not catch: a key released to a non-buyer for a post that has
/// at least one buyer (indistinguishable on chain from the buyer sharing it),
/// and a release that is undone by a reorg (operators read at `safe` for this
/// reason). Like the paywall, this contract has no owner and no upgrade path.
contract OperatorBond {
    /// @notice Seal's IBE identity tag, prefixed to every identity.
    bytes public constant DST_ID = "SUI-SEAL-IBE-BLS12381-00";
    /// @notice Hash-to-curve tag Seal (fastcrypto, blst) uses for G1.
    bytes public constant DST_G1 = "BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";
    /// @notice Share of a slashed stake paid to the reporter; the rest is burned.
    uint16 public constant REPORTER_BPS = 5_000;
    /// @notice Where the non-reporter share of a slashed stake goes.
    address public constant BURN = 0x000000000000000000000000000000000000dEaD;
    /// @notice Longest accepted operator URL, in bytes.
    uint256 public constant MAX_URL_LENGTH = 256;

    struct Operator {
        /// @dev Seal service id; key servers sign their proof of possession over it.
        bytes32 serviceId;
        /// @dev Key server base URL, e.g. https://keys.example.com.
        string url;
        /// @dev IBE master public key, EIP-2537 G2 encoding (256 bytes).
        bytes masterPublicKey;
        uint256 stake;
        /// @dev Zero while bonded; otherwise when the stake can be withdrawn.
        uint64 exitAt;
        bool slashed;
    }

    IStakeToken public immutable stakeToken;
    IPaywallAccess public immutable paywall;
    /// @notice Stake an operator needs to count as active.
    uint256 public immutable minStake;
    /// @notice Seconds between `requestExit` and `withdraw`, during which the
    /// stake can still be slashed.
    uint64 public immutable unbondingPeriod;

    mapping(address operator => Operator) private _operators;
    mapping(bytes32 serviceId => address operator) public operatorOf;
    address[] private _all;

    event Registered(address indexed operator, bytes32 indexed serviceId, string url, uint256 stake);
    event StakeAdded(address indexed operator, uint256 amount);
    event UrlChanged(address indexed operator, string url);
    event ExitRequested(address indexed operator, uint64 exitAt);
    event Withdrawn(address indexed operator, uint256 amount);
    event Slashed(
        address indexed operator,
        bytes32 indexed contentId,
        address indexed reporter,
        uint256 reward,
        uint256 burned
    );

    error ZeroAddress();
    error AlreadyRegistered();
    error ServiceIdTaken();
    error NotRegistered();
    error BadUrl();
    error StakeTooLow();
    error Exiting();
    error NotExiting();
    error StillUnbonding(uint64 exitAt);
    error AlreadySlashed();
    error NothingToSlash();
    error PostHasAccess(uint64 accessCount);
    error InvalidKey();
    error TransferFailed();

    constructor(IStakeToken token_, IPaywallAccess paywall_, uint256 minStake_, uint64 unbonding_) {
        if (address(token_) == address(0) || address(paywall_) == address(0)) revert ZeroAddress();
        stakeToken = token_;
        paywall = paywall_;
        minStake = minStake_;
        unbondingPeriod = unbonding_;
    }

    // ── Operators ──────────────────────────────────────────────────────────

    /// @notice Registers the caller as an operator and pulls `stake` tokens.
    /// @param masterPublicKey EIP-2537 G2 encoding of the IBE master public key;
    /// must be a valid subgroup point, or the key could never be slashed.
    function register(
        bytes32 serviceId,
        string calldata url,
        bytes calldata masterPublicKey,
        uint256 stake
    ) external {
        Operator storage op = _operators[msg.sender];
        if (op.masterPublicKey.length != 0) revert AlreadyRegistered();
        if (operatorOf[serviceId] != address(0)) revert ServiceIdTaken();
        _checkUrl(url);
        if (stake < minStake) revert StakeTooLow();
        BLS12381.requireValidG2(masterPublicKey);

        op.serviceId = serviceId;
        op.url = url;
        op.masterPublicKey = masterPublicKey;
        op.stake = stake;
        operatorOf[serviceId] = msg.sender;
        _all.push(msg.sender);
        _pull(stake);
        emit Registered(msg.sender, serviceId, url, stake);
    }

    /// @notice Adds to the caller's stake.
    function addStake(uint256 amount) external {
        Operator storage op = _bonded(msg.sender);
        op.stake += amount;
        _pull(amount);
        emit StakeAdded(msg.sender, amount);
    }

    /// @notice Moves the caller's key server.
    function setUrl(string calldata url) external {
        _bonded(msg.sender);
        _checkUrl(url);
        _operators[msg.sender].url = url;
        emit UrlChanged(msg.sender, url);
    }

    /// @notice Stops counting the caller as active and starts unbonding.
    /// Clients stop sealing new posts to the operator; it should keep serving
    /// keys for posts already sealed to it.
    function requestExit() external {
        Operator storage op = _bonded(msg.sender);
        uint64 exitAt = uint64(block.timestamp) + unbondingPeriod;
        op.exitAt = exitAt;
        emit ExitRequested(msg.sender, exitAt);
    }

    /// @notice Returns the stake once unbonding is over.
    function withdraw() external {
        Operator storage op = _operators[msg.sender];
        if (op.masterPublicKey.length == 0) revert NotRegistered();
        if (op.exitAt == 0) revert NotExiting();
        if (block.timestamp < op.exitAt) revert StillUnbonding(op.exitAt);
        uint256 amount = op.stake;
        op.stake = 0;
        if (amount > 0) _push(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ── Fraud proof ────────────────────────────────────────────────────────

    /// @notice Slashes `operator` for releasing the key of `contentId` while
    /// nobody had access to it. Half the stake goes to the caller, the rest is burned.
    /// @param userSecretKey The released key, EIP-2537 G1 encoding (128 bytes).
    function slashEarlyRelease(address operator, bytes32 contentId, bytes calldata userSecretKey)
        external
    {
        Operator storage op = _operators[operator];
        if (op.masterPublicKey.length == 0) revert NotRegistered();
        if (op.slashed) revert AlreadySlashed();
        if (op.stake == 0) revert NothingToSlash();
        uint64 count = paywall.accessCount(contentId);
        if (count != 0) revert PostHasAccess(count);
        if (!isKeyFor(operator, contentId, userSecretKey)) revert InvalidKey();

        uint256 stake = op.stake;
        op.stake = 0;
        op.slashed = true;
        uint256 reward = (stake * REPORTER_BPS) / 10_000;
        _push(msg.sender, reward);
        _push(BURN, stake - reward);
        emit Slashed(operator, contentId, msg.sender, reward, stake - reward);
    }

    // ── Views ──────────────────────────────────────────────────────────────

    /// @notice Seal namespace of posts sold through `paywall` on this chain.
    function sealNamespace() public view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(paywall)));
    }

    /// @notice Whether `userSecretKey` is `operator`'s key for `contentId`.
    function isKeyFor(address operator, bytes32 contentId, bytes calldata userSecretKey)
        public
        view
        returns (bool)
    {
        bytes memory mpk = _operators[operator].masterPublicKey;
        if (mpk.length == 0 || userSecretKey.length != BLS12381.G1_LENGTH) return false;
        bytes memory h =
            BLS12381.hashToG1(bytes.concat(DST_ID, sealNamespace(), contentId), DST_G1);
        return BLS12381.pairingMatches(userSecretKey, h, mpk);
    }

    /// @notice Bonded, not exiting, not slashed, with at least `minStake`.
    function isActive(address operator) public view returns (bool) {
        Operator storage op = _operators[operator];
        return op.masterPublicKey.length != 0 && !op.slashed && op.exitAt == 0
            && op.stake >= minStake;
    }

    /// @notice One operator's record.
    function getOperator(address operator) external view returns (Operator memory) {
        return _operators[operator];
    }

    /// @notice Every operator ever registered, active or not.
    function operatorCount() external view returns (uint256) {
        return _all.length;
    }

    /// @notice Operators clients may seal new posts to.
    function activeOperators() external view returns (address[] memory active) {
        uint256 n;
        active = new address[](_all.length);
        for (uint256 i = 0; i < _all.length; i++) {
            if (isActive(_all[i])) active[n++] = _all[i];
        }
        assembly {
            mstore(active, n)
        }
    }

    // ── Internal ───────────────────────────────────────────────────────────

    function _bonded(address operator) private view returns (Operator storage op) {
        op = _operators[operator];
        if (op.masterPublicKey.length == 0) revert NotRegistered();
        if (op.slashed) revert AlreadySlashed();
        if (op.exitAt != 0) revert Exiting();
    }

    function _checkUrl(string calldata url) private pure {
        bytes calldata b = bytes(url);
        if (b.length < 9 || b.length > MAX_URL_LENGTH) revert BadUrl();
        if (bytes8(b[:8]) != bytes8("https://")) revert BadUrl();
    }

    function _pull(uint256 amount) private {
        (bool ok, bytes memory data) = address(stakeToken).call(
            abi.encodeCall(IStakeToken.transferFrom, (msg.sender, address(this), amount))
        );
        _checkTransfer(ok, data);
    }

    function _push(address to, uint256 amount) private {
        (bool ok, bytes memory data) =
            address(stakeToken).call(abi.encodeCall(IStakeToken.transfer, (to, amount)));
        _checkTransfer(ok, data);
    }

    function _checkTransfer(bool ok, bytes memory data) private view {
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
        if (data.length == 0 && address(stakeToken).code.length == 0) revert TransferFailed();
    }
}
