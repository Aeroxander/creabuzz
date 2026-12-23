// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Ownable} from "oz5/access/Ownable.sol";
import {ERC1155} from "oz5/token/ERC1155/ERC1155.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {SafeERC20} from "oz5/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "oz5/utils/ReentrancyGuard.sol";

/// @title GameItems
/// @notice On-chain items for Creaton Play games: each item is an ERC-1155 token identified by its package digest and
/// SKU. The platform registers an item with its price in native ETH, supply cap and creator payout address; a player
/// buys it with one payable call (from a browser wallet or a passkey smart account). The platform's fee is taken from
/// the sale and the rest goes straight to the game's creator.
///
/// Host revenue share is intentionally not part of a sale yet: the agreed shape is a share of the creator's cut for
/// matches a host served, which needs match receipts and a payout ledger. The sale splits only the platform fee and the
/// creator here. An item is paid either in native ETH (`buy`) or in one configured ERC-20 (`setItemWithToken` and
/// `buyWithToken`), such as a game's presale `$GAME`; the item id and ownership model are the same.
contract GameItems is ERC1155, Ownable, ReentrancyGuard {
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

    /// @notice The most the platform fee may ever be set to, in basis points (20%).
    uint16 public constant MAX_FEE_BPS = 2000;

    /// @notice Where the platform fee is paid.
    address payable public treasury;

    /// @notice The platform's share of each sale, in basis points. Starts at the constructor value.
    uint16 public platformFeeBps;

    /// @notice The item registered for each token id.
    mapping(uint256 tokenId => Item) public items;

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

    /// @notice A player bought `quantity` copies of an item.
    event ItemBought(
        uint256 indexed tokenId,
        address indexed buyer,
        uint256 quantity,
        uint256 paid,
        address indexed creator,
        uint256 platformFee
    );

    /// @notice The platform fee changed.
    event PlatformFeeSet(uint16 feeBps);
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

    /// @param owner_ The platform address allowed to register items and change fees.
    /// @param treasury_ Where platform fees go. May be the zero address only when the fee is zero.
    /// @param platformFeeBps_ The platform's initial share in basis points (0–2000).
    constructor(address owner_, address payable treasury_, uint16 platformFeeBps_) ERC1155("") Ownable(owner_) {
        if (platformFeeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        if (treasury_ == address(0) && platformFeeBps_ != 0) revert ZeroAddress();
        treasury = treasury_;
        platformFeeBps = platformFeeBps_;
    }

    /// @notice The full item record for a token id (the generated getter returns a tuple; this returns the struct).
    function getItem(uint256 id) external view returns (Item memory) {
        return items[id];
    }

    /// @notice The ERC-1155 id for an item: a hash of its package digest and SKU.
    function tokenIdFor(bytes32 packageId, string calldata sku) public pure returns (uint256) {
        return uint256(keccak256(abi.encode(packageId, sku)));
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
        if (quantity == 0 || quantity > 100) revert BadQuantity();
        Item storage item = items[id];
        if (!item.active) revert NotForSale();
        if (item.paymentToken != address(0)) revert NativeNotAccepted();
        if (item.maxSupply != 0) {
            uint256 remaining = item.maxSupply - item.minted;
            if (quantity > remaining) revert SoldOut(remaining);
        }
        uint256 total = item.price * quantity;
        if (msg.value != total) revert WrongPayment(total, msg.value);

        item.minted += quantity;
        _mint(msg.sender, id, quantity, "");

        uint256 platformFee = (total * platformFeeBps) / 10_000;
        if (platformFee != 0) {
            (bool feePaid,) = treasury.call{value: platformFee}("");
            if (!feePaid) revert ZeroAddress();
        }
        uint256 creatorPaid = total - platformFee;
        if (creatorPaid != 0) {
            (bool paid,) = item.creator.call{value: creatorPaid}("");
            if (!paid) revert ZeroAddress();
        }
        emit ItemBought(id, msg.sender, quantity, total, item.creator, platformFee);
    }

    /// @notice Buy one or more copies of an item priced in its ERC-20; the buyer must have approved this store.
    /// @dev The item is marked sold before the token transfers; `nonReentrant` guards a token with callbacks.
    function buyWithToken(uint256 id, uint256 quantity) external nonReentrant {
        if (quantity == 0 || quantity > 100) revert BadQuantity();
        Item storage item = items[id];
        if (!item.active) revert NotForSale();
        if (item.paymentToken == address(0)) revert TokenNotAccepted();
        if (item.maxSupply != 0) {
            uint256 remaining = item.maxSupply - item.minted;
            if (quantity > remaining) revert SoldOut(remaining);
        }
        uint256 total = item.price * quantity;

        item.minted += quantity;
        _mint(msg.sender, id, quantity, "");

        IERC20 token = IERC20(item.paymentToken);
        uint256 platformFee = (total * platformFeeBps) / 10_000;
        if (platformFee != 0) token.safeTransferFrom(msg.sender, treasury, platformFee);
        uint256 creatorPaid = total - platformFee;
        if (creatorPaid != 0) token.safeTransferFrom(msg.sender, item.creator, creatorPaid);
        emit ItemBought(id, msg.sender, quantity, total, item.creator, platformFee);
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
