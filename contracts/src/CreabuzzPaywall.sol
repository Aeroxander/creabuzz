// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// @notice Minimal ERC-20 surface used by the paywall.
interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title CreabuzzPaywall
/// @notice Records who paid for which sealed post. Key servers release Seal key
/// shares for a post only when `hasAccess(buyer, contentId)` is true.
/// @dev Deliberately has no owner, no admin and no upgrade path: anyone able to
/// set `hasAccess` for a post they did not create would hold a backdoor key.
/// Seal identity namespace for this contract:
/// `keccak256(abi.encode(block.chainid, address(this)))`.
contract CreabuzzPaywall {
    /// @notice Maximum platform fee: 10%.
    uint16 public constant MAX_FEE_BPS = 1_000;

    struct Listing {
        address creator;
        address payout;
        uint256 price;
        bool active;
        /// @dev Buyers plus gifts. Never includes the creator implicitly, so an
        /// operator key for a post with zero access is evidence of early release.
        uint64 accessCount;
    }

    /// @notice Payment token (USDC on Base).
    IERC20 public immutable token;
    /// @notice Receives the platform fee.
    address public immutable feeRecipient;
    /// @notice Platform fee in basis points of the price.
    uint16 public immutable feeBps;

    mapping(bytes32 contentId => Listing) private _listings;
    mapping(bytes32 contentId => mapping(address user => bool)) private _access;

    event ContentListed(
        bytes32 indexed contentId, address indexed creator, address payout, uint256 price
    );
    event PriceChanged(bytes32 indexed contentId, uint256 price);
    event ActiveChanged(bytes32 indexed contentId, bool active);
    event Purchased(
        bytes32 indexed contentId, address indexed beneficiary, address indexed payer, uint256 price
    );
    event Granted(bytes32 indexed contentId, address indexed beneficiary);

    error FeeTooHigh();
    error ZeroAddress();
    error AlreadyListed();
    error NotListed();
    error NotCreator();
    error NotActive();
    error AlreadyHasAccess();
    error PriceAboveMax(uint256 price, uint256 maxPrice);
    error TransferFailed();

    constructor(IERC20 token_, address feeRecipient_, uint16 feeBps_) {
        if (address(token_) == address(0) || feeRecipient_ == address(0)) revert ZeroAddress();
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        token = token_;
        feeRecipient = feeRecipient_;
        feeBps = feeBps_;
    }

    // ── Creator ────────────────────────────────────────────────────────────

    /// @notice Id a creator's post gets for `salt`. Bound to the creator so ids
    /// cannot be squatted by front-running `list`.
    function contentIdFor(address creator, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(creator, salt));
    }

    /// @notice Registers a post. Call before sealing it, with the same salt.
    function list(bytes32 salt, uint256 price, address payout)
        external
        returns (bytes32 contentId)
    {
        if (payout == address(0)) revert ZeroAddress();
        contentId = contentIdFor(msg.sender, salt);
        if (_listings[contentId].creator != address(0)) revert AlreadyListed();
        _listings[contentId] = Listing({
            creator: msg.sender, payout: payout, price: price, active: true, accessCount: 0
        });
        emit ContentListed(contentId, msg.sender, payout, price);
    }

    /// @notice Changes the price for future buyers. Past buyers keep access.
    function setPrice(bytes32 contentId, uint256 price) external {
        _onlyCreator(contentId).price = price;
        emit PriceChanged(contentId, price);
    }

    /// @notice Stops or resumes sales. Past buyers keep access either way.
    function setActive(bytes32 contentId, bool active) external {
        _onlyCreator(contentId).active = active;
        emit ActiveChanged(contentId, active);
    }

    /// @notice Gives access for free. Only the creator can, and only to their
    /// own posts. A creator who wants their own post on a new device grants
    /// themselves.
    function grant(bytes32 contentId, address beneficiary) external {
        Listing storage listing = _onlyCreator(contentId);
        _grant(listing, contentId, beneficiary);
        emit Granted(contentId, beneficiary);
    }

    // ── Buyer ──────────────────────────────────────────────────────────────

    /// @notice Pays for a post on behalf of `beneficiary`.
    /// @param maxPrice Reverts if the creator raised the price above this
    /// after the buyer saw it.
    function buy(bytes32 contentId, address beneficiary, uint256 maxPrice) external {
        Listing storage listing = _listings[contentId];
        if (listing.creator == address(0)) revert NotListed();
        if (!listing.active) revert NotActive();
        uint256 price = listing.price;
        if (price > maxPrice) revert PriceAboveMax(price, maxPrice);

        _grant(listing, contentId, beneficiary);

        uint256 fee = (price * feeBps) / 10_000;
        if (price - fee > 0) _transferFrom(msg.sender, listing.payout, price - fee);
        if (fee > 0) _transferFrom(msg.sender, feeRecipient, fee);

        emit Purchased(contentId, beneficiary, msg.sender, price);
    }

    // ── Views ──────────────────────────────────────────────────────────────

    /// @notice The only function key servers call.
    function hasAccess(address user, bytes32 contentId) external view returns (bool) {
        return _access[contentId][user];
    }

    /// @notice Buyers plus gifts for a post. Zero means no key should exist.
    function accessCount(bytes32 contentId) external view returns (uint64) {
        return _listings[contentId].accessCount;
    }

    /// @notice Full listing.
    function getListing(bytes32 contentId) external view returns (Listing memory) {
        return _listings[contentId];
    }

    /// @notice Seal identity namespace for posts sold through this contract.
    function sealNamespace() external view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(this)));
    }

    // ── Internal ───────────────────────────────────────────────────────────

    function _onlyCreator(bytes32 contentId) private view returns (Listing storage listing) {
        listing = _listings[contentId];
        if (listing.creator == address(0)) revert NotListed();
        if (listing.creator != msg.sender) revert NotCreator();
    }

    function _grant(Listing storage listing, bytes32 contentId, address beneficiary) private {
        if (beneficiary == address(0)) revert ZeroAddress();
        if (_access[contentId][beneficiary]) revert AlreadyHasAccess();
        _access[contentId][beneficiary] = true;
        listing.accessCount += 1;
    }

    /// @dev Accepts tokens that return `true` or nothing; rejects `false` and reverts.
    function _transferFrom(address from, address to, uint256 amount) private {
        (bool ok, bytes memory data) =
            address(token).call(abi.encodeCall(IERC20.transferFrom, (from, to, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
        if (data.length == 0 && address(token).code.length == 0) revert TransferFailed();
    }
}
