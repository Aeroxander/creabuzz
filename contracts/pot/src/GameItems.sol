// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Ownable} from "oz5/access/Ownable.sol";
import {ERC1155} from "oz5/token/ERC1155/ERC1155.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {SafeERC20} from "oz5/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "oz5/utils/ReentrancyGuard.sol";
import {ECDSA} from "oz5/utils/cryptography/ECDSA.sol";
import {EIP712} from "oz5/utils/cryptography/EIP712.sol";

/// @title GameItems
/// @notice On-chain items for Creaton Play games: each item is an ERC-1155 token identified by its package digest and
/// SKU. The platform registers an item with its price in native ETH, supply cap and creator payout address; a player
/// buys it with one payable call (from a browser wallet or a passkey smart account). The platform's fee is taken from
/// the sale and the rest goes straight to the game's creator.
///
/// An item is paid either in native ETH (`buy`) or in one configured ERC-20 (`setItemWithToken` and `buyWithToken`),
/// such as a game's presale `$GAME`. An attributed purchase (`buyForMatch` / `buyWithTokenForMatch`) splits the
/// creator's net revenue with the host: host share = hostShareBps of (paid - platform fee). The host address and share
/// must be attested by the platform's EIP-712 `matchAttestor` over (match key, package, host, hostShareBps); the
/// signature is reused for purchases in the same match and verified against the item's package.
contract GameItems is ERC1155, Ownable, ReentrancyGuard, EIP712 {
    using SafeERC20 for IERC20;

    /// @notice A registered item. `maxSupply == 0` means unlimited.
    struct Item {
        bytes32 packageId;
        string sku;
        uint256 price;
        uint256 maxSupply;
        uint256 minted;
        address payable creator;
        bool active;
        string uri;
        /// @notice The ERC-20 accepted for this item; zero means native ETH.
        address paymentToken;
    }

    /// @notice One item a creator registers in a self-service batch.
    struct ItemInput {
        string sku;
        uint256 price;
        uint256 maxSupply;
        string uri;
        bool active;
        /// @notice The ERC-20 accepted for this item; zero means native ETH.
        address paymentToken;
    }

    /// @notice The most the platform fee may ever be set to, in basis points (20%).
    uint16 public constant MAX_FEE_BPS = 2000;

    /// @notice The most items in one self-service batch (matches the manifest item limit).
    uint256 public constant MAX_ITEM_BATCH = 50;

    /// @notice The platform address whose EIP-712 signature attests a match's host share. Set at construction to the
    /// owner; the owner can rotate it.
    address public matchAttestor;

    bytes32 private constant MATCH_ATTESTATION_TYPEHASH =
        keccak256("MatchAttestation(bytes32 matchKey,bytes32 packageId,address host,uint16 hostShareBps)");

    /// @notice Where the platform fee is paid.
    address payable public treasury;

    /// @notice The platform's share of each sale, in basis points. Starts at the constructor value.
    uint16 public platformFeeBps;

    /// @notice The item registered for each token id.
    mapping(uint256 tokenId => Item) public items;

    /// @notice The payout address the platform has attested for a package; zero means not attested.
    mapping(bytes32 packageId => address creator) public creatorAttestation;

    /// @notice Optional per-package admin (a builder passkey or DAO multisig); zero means only the platform owner.
    /// A package admin may attest or remove that package's creator payout address, but cannot change fees, treasury or
    /// the match attestor.
    mapping(bytes32 packageId => address admin) public packageAdmin;

    /// @notice One item was registered or changed.
    event ItemSet(
        uint256 indexed tokenId,
        bytes32 indexed packageId,
        string sku,
        uint256 price,
        uint256 maxSupply,
        address indexed creator,
        bool active,
        string uri
    );

    /// @notice A player bought `quantity` copies of an item. `paymentToken` is zero for native ETH; `matchKey` is zero
    /// for an unattributed purchase and otherwise names the match; `host`, `hostShareBps` and `hostShare` record the
    /// host split (zero for an unattributed purchase). `paid = platformFee + hostShare + creatorPaid`.
    event ItemBought(
        uint256 indexed tokenId,
        address indexed buyer,
        uint256 quantity,
        uint256 paid,
        address indexed creator,
        uint256 platformFee,
        address paymentToken,
        bytes32 matchKey,
        address host,
        uint16 hostShareBps,
        uint256 hostShare
    );

    /// @notice The platform attested a creator payout address for a package.
    event CreatorAttested(bytes32 indexed packageId, address indexed creator, address indexed by);
    /// @notice The platform removed a package's creator attestation.
    event CreatorUnattested(bytes32 indexed packageId, address indexed creator, address indexed by);
    /// @notice A package's admin role changed; zero clears it.
    event PackageAdminSet(bytes32 indexed packageId, address indexed admin, address indexed by);
    /// @notice An attested creator registered or updated a batch of items.
    event ItemsRegistered(bytes32 indexed packageId, address indexed creator, uint256 count);

    /// @notice The platform fee changed.
    event PlatformFeeSet(uint16 feeBps);
    /// @notice The address that signs match host-share attestations changed.
    event MatchAttestorSet(address indexed attestor);
    /// @notice The treasury changed.
    event TreasurySet(address indexed treasury);

    error NotForSale();
    error BadQuantity();
    error WrongPayment(uint256 expected, uint256 sent);
    error SoldOut(uint256 remaining);
    error BadItem();
    error FeeTooHigh();
    error ZeroAddress();
    error NativeNotAccepted();
    error TokenNotAccepted();
    error NotAttested();
    error BadBatch();
    error BadMatchKey();
    error BadHostShare();
    error BadAttestation();
    error NotPackageAdmin();

    /// @param owner_ The platform address allowed to register items and change fees.
    /// @param treasury_ Where platform fees go. May be the zero address only when the fee is zero.
    /// @param platformFeeBps_ The platform's initial share in basis points (0–2000).
    constructor(address owner_, address payable treasury_, uint16 platformFeeBps_)
        ERC1155("")
        Ownable(owner_)
        EIP712("CreatonGameItems", "1")
    {
        if (platformFeeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        if (treasury_ == address(0) && platformFeeBps_ != 0) revert ZeroAddress();
        treasury = treasury_;
        platformFeeBps = platformFeeBps_;
        matchAttestor = owner_;
    }

    /// @notice The full item record for a token id (the generated getter returns a tuple; this returns the struct).
    function getItem(uint256 id) external view returns (Item memory) {
        return items[id];
    }

    /// @notice The ERC-1155 id for an item: a hash of its package digest and SKU.
    function tokenIdFor(bytes32 packageId, string calldata sku) public pure returns (uint256) {
        return uint256(keccak256(abi.encode(packageId, sku)));
    }

    /// @notice Set or clear a package's admin (a builder passkey or DAO multisig). Only the platform owner may do this.
    /// A zero address clears the role, returning control to the platform owner.
    function setPackageAdmin(bytes32 packageId, address admin) external onlyOwner {
        if (packageId == bytes32(0)) revert BadItem();
        packageAdmin[packageId] = admin;
        emit PackageAdminSet(packageId, admin, msg.sender);
    }

    /// @dev The platform owner or this package's admin may manage the package's creator attestation.
    function _onlyPackageAdmin(bytes32 packageId) internal view {
        if (msg.sender != owner() && msg.sender != packageAdmin[packageId]) revert NotPackageAdmin();
    }

    /// @notice Attest `creator` as the self-service operator for `packageId`. The platform owner or that package's
    /// admin (the builder passkey / DAO multisig) may do this. Re-attesting replaces the address; existing items keep
    /// the creator recorded on them until updated.
    function attestCreator(bytes32 packageId, address creator) external {
        _onlyPackageAdmin(packageId);
        if (packageId == bytes32(0) || creator == address(0)) revert BadItem();
        creatorAttestation[packageId] = creator;
        emit CreatorAttested(packageId, creator, msg.sender);
    }

    /// @notice Remove a package's creator attestation. The platform owner or that package's admin may do this.
    function unattestCreator(bytes32 packageId) external {
        _onlyPackageAdmin(packageId);
        address previous = creatorAttestation[packageId];
        if (previous == address(0)) revert NotAttested();
        delete creatorAttestation[packageId];
        emit CreatorUnattested(packageId, previous, msg.sender);
    }

    /// @notice Register or update one batch of items for a package the caller is attested for.
    /// @dev Each item is validated like `setItem`/`setItemWithToken`: non-empty SKU up to 64 bytes, `maxSupply` not below
    /// what was already minted, token items carry a non-zero payment token (price is in that token's base units), and
    /// `creator` is always `msg.sender`. A zero price is allowed and means a free item, matching the owner path.
    /// Duplicate SKUs in one batch are refused. The platform-owner `setItem` path remains available for migration.
    function registerItems(bytes32 packageId, ItemInput[] calldata inputs) external {
        if (creatorAttestation[packageId] != msg.sender) revert NotAttested();
        uint256 count = inputs.length;
        if (count == 0 || count > MAX_ITEM_BATCH) revert BadBatch();
        for (uint256 i = 0; i < count; ++i) {
            ItemInput calldata input = inputs[i];
            uint256 skuLength = bytes(input.sku).length;
            if (skuLength == 0 || skuLength > 64) revert BadItem();
            for (uint256 j = 0; j < i; ++j) {
                if (keccak256(bytes(inputs[j].sku)) == keccak256(bytes(input.sku))) revert BadItem();
            }
            uint256 id = tokenIdFor(packageId, input.sku);
            Item storage item = items[id];
            if (input.maxSupply != 0 && input.maxSupply < item.minted) revert BadItem();
            item.packageId = packageId;
            item.sku = input.sku;
            item.price = input.price;
            item.maxSupply = input.maxSupply;
            item.creator = payable(msg.sender);
            item.active = input.active;
            item.uri = input.uri;
            item.paymentToken = input.paymentToken;
            emit ItemSet(id, packageId, input.sku, input.price, input.maxSupply, msg.sender, input.active, input.uri);
        }
        emit ItemsRegistered(packageId, msg.sender, count);
    }

    /// @notice Register or update an item. Only the platform owner may do this.
    /// @dev `maxSupply` may not be lowered below what has already been minted. Updating does not change existing owners.
    function setItem(
        bytes32 packageId,
        string calldata sku,
        uint256 price,
        uint256 maxSupply,
        address payable creator,
        string calldata uri_,
        bool active
    ) external onlyOwner returns (uint256 id) {
        if (creator == address(0) || bytes(sku).length == 0 || bytes(sku).length > 64) {
            revert BadItem();
        }
        id = tokenIdFor(packageId, sku);
        Item storage item = items[id];
        if (maxSupply != 0 && maxSupply < item.minted) revert BadItem();
        item.packageId = packageId;
        item.sku = sku;
        item.price = price;
        item.maxSupply = maxSupply;
        item.creator = creator;
        item.active = active;
        item.uri = uri_;
        item.paymentToken = address(0);
        emit ItemSet(id, packageId, sku, price, maxSupply, creator, active, uri_);
    }

    /// @notice Register or update an item priced in an ERC-20 (for example a game's presale `$GAME`).
    /// @dev Same rules as `setItem`; `paymentToken` must not be zero. The price is in `paymentToken` base units.
    function setItemWithToken(
        bytes32 packageId,
        string calldata sku,
        uint256 price,
        uint256 maxSupply,
        address payable creator,
        string calldata uri_,
        bool active,
        address paymentToken
    ) external onlyOwner returns (uint256 id) {
        if (paymentToken == address(0)) revert ZeroAddress();
        if (creator == address(0) || bytes(sku).length == 0 || bytes(sku).length > 64) {
            revert BadItem();
        }
        id = tokenIdFor(packageId, sku);
        Item storage item = items[id];
        if (maxSupply != 0 && maxSupply < item.minted) revert BadItem();
        item.packageId = packageId;
        item.sku = sku;
        item.price = price;
        item.maxSupply = maxSupply;
        item.creator = creator;
        item.active = active;
        item.uri = uri_;
        item.paymentToken = paymentToken;
        emit ItemSet(id, packageId, sku, price, maxSupply, creator, active, uri_);
    }

    /// @notice Buy one or more copies of an item. Send exactly `price * quantity` wei.
    /// @dev The item is marked sold before the payouts; `nonReentrant` also guards a creator contract that tries to call
    /// back into `buy` from its receive function.
    function buy(uint256 id, uint256 quantity) external payable nonReentrant {
        _buyNative(id, quantity, bytes32(0), address(0), 0, "", false);
    }

    /// @notice Buy an item attributed to a match; the host's share of the creator's net is paid to `host` immediately.
    /// `attestation` is the platform matchAttestor's EIP-712 signature over
    /// (matchKey, item.packageId, host, hostShareBps). The signature can be reused for purchases in the same match.
    function buyForMatch(
        uint256 id,
        uint256 quantity,
        bytes32 matchKey,
        address host,
        uint16 hostShareBps,
        bytes calldata attestation
    ) external payable nonReentrant {
        _buyNative(id, quantity, matchKey, host, hostShareBps, attestation, true);
    }

    /// @notice Buy one or more copies of an item priced in its ERC-20; the buyer must have approved this store.
    /// @dev The item is marked sold before the token transfers; `nonReentrant` guards a token with callbacks.
    function buyWithToken(uint256 id, uint256 quantity) external nonReentrant {
        _buyWithToken(id, quantity, bytes32(0), address(0), 0, "", false);
    }

    /// @notice Buy a token-priced item attributed to a match; the host share is paid in the item's ERC-20 immediately.
    function buyWithTokenForMatch(
        uint256 id,
        uint256 quantity,
        bytes32 matchKey,
        address host,
        uint16 hostShareBps,
        bytes calldata attestation
    ) external nonReentrant {
        _buyWithToken(id, quantity, matchKey, host, hostShareBps, attestation, true);
    }

    /// @notice Rotate the platform address that signs match host-share attestations. Only the owner may do this.
    function setMatchAttestor(address attestor) external onlyOwner {
        if (attestor == address(0)) revert BadAttestation();
        matchAttestor = attestor;
        emit MatchAttestorSet(attestor);
    }

    function _verifyMatchAttestation(
        bytes32 packageId,
        bytes32 matchKey,
        address host,
        uint16 hostShareBps,
        bytes memory attestation
    ) internal view {
        if (matchKey == bytes32(0)) revert BadMatchKey();
        if (host == address(0) || hostShareBps > 10_000) revert BadHostShare();
        if (matchAttestor == address(0)) revert BadAttestation();
        bytes32 structHash = keccak256(abi.encode(MATCH_ATTESTATION_TYPEHASH, matchKey, packageId, host, hostShareBps));
        address signer = ECDSA.recover(_hashTypedDataV4(structHash), attestation);
        if (signer != matchAttestor) revert BadAttestation();
    }

    /// @notice Split `total`: platform fee first, then `hostShareBps` of the remaining creator net to the host, remainder
    /// to the creator. Rounds host share down so the creator never receives less than the exact integer share.
    function _splitSale(uint256 total, uint16 hostShareBps)
        internal
        view
        returns (uint256 platformFee, uint256 hostShare, uint256 creatorPaid)
    {
        platformFee = (total * platformFeeBps) / 10_000;
        uint256 creatorNet = total - platformFee;
        hostShare = (creatorNet * hostShareBps) / 10_000;
        creatorPaid = creatorNet - hostShare;
    }

    function _buyNative(
        uint256 id,
        uint256 quantity,
        bytes32 matchKey,
        address host,
        uint16 hostShareBps,
        bytes memory attestation,
        bool attributed
    ) internal {
        if (quantity == 0 || quantity > 100) revert BadQuantity();
        Item storage item = items[id];
        if (!item.active) revert NotForSale();
        if (item.paymentToken != address(0)) revert NativeNotAccepted();
        if (attributed) {
            _verifyMatchAttestation(item.packageId, matchKey, host, hostShareBps, attestation);
        }
        if (item.maxSupply != 0) {
            uint256 remaining = item.maxSupply - item.minted;
            if (quantity > remaining) revert SoldOut(remaining);
        }
        uint256 total = item.price * quantity;
        if (msg.value != total) revert WrongPayment(total, msg.value);

        item.minted += quantity;
        _mint(msg.sender, id, quantity, "");

        (uint256 platformFee, uint256 hostShare, uint256 creatorPaid) = _splitSale(total, hostShareBps);
        if (platformFee != 0) {
            (bool feePaid,) = treasury.call{value: platformFee}("");
            if (!feePaid) revert ZeroAddress();
        }
        if (hostShare != 0) {
            (bool hostPaid,) = host.call{value: hostShare}("");
            if (!hostPaid) revert ZeroAddress();
        }
        if (creatorPaid != 0) {
            (bool paid,) = item.creator.call{value: creatorPaid}("");
            if (!paid) revert ZeroAddress();
        }
        emit ItemBought(
            id,
            msg.sender,
            quantity,
            total,
            item.creator,
            platformFee,
            address(0),
            matchKey,
            host,
            hostShareBps,
            hostShare
        );
    }

    function _buyWithToken(
        uint256 id,
        uint256 quantity,
        bytes32 matchKey,
        address host,
        uint16 hostShareBps,
        bytes memory attestation,
        bool attributed
    ) internal {
        if (quantity == 0 || quantity > 100) revert BadQuantity();
        Item storage item = items[id];
        if (!item.active) revert NotForSale();
        if (item.paymentToken == address(0)) revert TokenNotAccepted();
        if (attributed) {
            _verifyMatchAttestation(item.packageId, matchKey, host, hostShareBps, attestation);
        }
        if (item.maxSupply != 0) {
            uint256 remaining = item.maxSupply - item.minted;
            if (quantity > remaining) revert SoldOut(remaining);
        }
        uint256 total = item.price * quantity;

        item.minted += quantity;
        _mint(msg.sender, id, quantity, "");

        IERC20 token = IERC20(item.paymentToken);
        (uint256 platformFee, uint256 hostShare, uint256 creatorPaid) = _splitSale(total, hostShareBps);
        if (platformFee != 0) token.safeTransferFrom(msg.sender, treasury, platformFee);
        if (hostShare != 0) token.safeTransferFrom(msg.sender, host, hostShare);
        if (creatorPaid != 0) token.safeTransferFrom(msg.sender, item.creator, creatorPaid);
        emit ItemBought(
            id,
            msg.sender,
            quantity,
            total,
            item.creator,
            platformFee,
            item.paymentToken,
            matchKey,
            host,
            hostShareBps,
            hostShare
        );
    }

    /// @notice Change the platform fee (at most 20%). Only the platform owner may do this.
    function setPlatformFeeBps(uint16 feeBps) external onlyOwner {
        if (feeBps > MAX_FEE_BPS) revert FeeTooHigh();
        if (feeBps != 0 && treasury == address(0)) revert ZeroAddress();
        platformFeeBps = feeBps;
        emit PlatformFeeSet(feeBps);
    }

    /// @notice Change where platform fees are paid. Only the platform owner may do this.
    function setTreasury(address payable newTreasury) external onlyOwner {
        if (newTreasury == address(0) && platformFeeBps != 0) revert ZeroAddress();
        treasury = newTreasury;
        emit TreasurySet(newTreasury);
    }

    /// @inheritdoc ERC1155
    function uri(uint256 id) public view override returns (string memory) {
        string memory itemUri = items[id].uri;
        return bytes(itemUri).length == 0 ? super.uri(id) : itemUri;
    }
}
