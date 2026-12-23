// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Ownable} from "oz5/access/Ownable.sol";
import {IERC20} from "oz5/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "oz5/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "oz5/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "oz5/utils/ReentrancyGuard.sol";
import {Math} from "oz5/utils/math/Math.sol";

/// @title GameTokenPresale
/// @notice A game's fixed-price first sale. Buyers pay `currency` (CREATE or another ERC-20) at the creator-set
/// `price` and receive `$GAME` immediately; the tokens are usable in the game before any auction or pool exists.
/// The owner may change the price while the sale is open (existing purchases keep the price they paid), or close the
/// sale before it sells out. A sold-out sale closes automatically.
///
/// The CCA starts only after this sale sells out (or the creator closes it). The CCA floor is derived off-chain from
/// the presale price plus a spread; this contract stores the last price and emits it on every purchase.
contract GameTokenPresale is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The `$GAME` token being sold.
    IERC20 public immutable token;
    /// @notice The ERC-20 the presale is priced in (CREATE for a game launch).
    IERC20 public immutable currency;
    /// @notice The `$GAME` decimals, cached; `price` is per 10**tokenDecimals base units.
    uint8 public immutable tokenDecimals;
    /// @notice Where the sale proceeds are paid.
    address public immutable proceedsRecipient;
    /// @notice The most `$GAME` base units this sale can sell.
    uint256 public immutable cap;

    /// @notice Price in currency base units per whole `$GAME` token (10**tokenDecimals base units).
    uint256 public price;
    /// @notice `$GAME` base units sold so far.
    uint256 public sold;
    /// @notice True once sold out or closed by the owner; no further purchases.
    bool public closed;

    event PriceChanged(uint256 indexed oldPrice, uint256 newPrice);
    event Funded(address indexed from, uint256 amount);
    event Purchased(
        address indexed buyer, uint256 indexed amount, uint256 cost, uint256 pricePerWholeToken, bool soldOut
    );
    event Closed(address indexed by, uint256 sold);

    error BadSetup();
    error BadPrice();
    error BadAmount();
    error NotOpen();
    error SoldOut(uint256 remaining);
    error NotClosed();

    /// @param token_ The `$GAME` ERC-20; its whole-token unit is 10**decimals.
    /// @param currency_ The payment ERC-20 (CREATE).
    /// @param owner_ The creator/operator allowed to set the price, fund, close and sweep.
    /// @param proceedsRecipient_ Where presale proceeds go; must not be zero.
    /// @param cap_ The presale cap in `$GAME` base units; must be positive.
    /// @param price_ Initial price in currency base units per whole `$GAME` token; must be positive.
    constructor(
        IERC20 token_,
        IERC20 currency_,
        address owner_,
        address proceedsRecipient_,
        uint256 cap_,
        uint256 price_
    ) Ownable(owner_) {
        if (
            address(token_) == address(0) || address(currency_) == address(0) || proceedsRecipient_ == address(0)
                || cap_ == 0 || price_ == 0 || address(token_) == address(currency_)
        ) revert BadSetup();
        token = token_;
        currency = currency_;
        tokenDecimals = IERC20Metadata(address(token_)).decimals();
        proceedsRecipient = proceedsRecipient_;
        cap = cap_;
        price = price_;
        emit PriceChanged(0, price_);
    }

    /// @notice The `$GAME` base units still available.
    function remaining() external view returns (uint256) {
        return cap - sold;
    }

    /// @notice What `amount` base units of `$GAME` cost at the current price (rounded up, so dust is never free).
    function quote(uint256 amount) public view returns (uint256) {
        return Math.mulDiv(amount, price, 10 ** tokenDecimals, Math.Rounding.Ceil);
    }

    /// @notice Change the price for new purchases while the sale is open. Existing purchases are unaffected.
    function setPrice(uint256 newPrice) external onlyOwner {
        if (closed) revert NotOpen();
        if (newPrice == 0) revert BadPrice();
        uint256 oldPrice = price;
        price = newPrice;
        emit PriceChanged(oldPrice, newPrice);
    }

    /// @notice Move the sale's `$GAME` allocation into this contract. The owner must approve this contract first.
    /// @dev Calling again tops up to `cap`; it never pulls more than the outstanding allocation.
    function fund() external onlyOwner nonReentrant {
        uint256 balance = token.balanceOf(address(this));
        uint256 remainingAllocation = cap - sold;
        uint256 need = remainingAllocation > balance ? remainingAllocation - balance : 0;
        if (need == 0) return;
        token.safeTransferFrom(msg.sender, address(this), need);
        emit Funded(msg.sender, need);
    }

    /// @notice Buy `amount` base units of `$GAME`; the tokens arrive in the same transaction.
    /// @dev State is updated before the token transfers; `nonReentrant` guards a token with callbacks.
    function buy(uint256 amount) external nonReentrant {
        if (closed) revert NotOpen();
        if (amount == 0) revert BadAmount();
        uint256 left = cap - sold;
        if (amount > left) revert SoldOut(left);
        uint256 cost = quote(amount);
        if (cost == 0) revert BadPrice();

        sold += amount;
        bool soldOut = sold == cap;
        if (soldOut) closed = true;

        token.safeTransfer(msg.sender, amount);
        currency.safeTransferFrom(msg.sender, proceedsRecipient, cost);

        emit Purchased(msg.sender, amount, cost, price, soldOut);
    }

    /// @notice Close the sale before it sells out. Sold tokens stay with their buyers; no refunds are implied.
    function close() external onlyOwner {
        if (closed) revert NotOpen();
        closed = true;
        emit Closed(msg.sender, sold);
    }

    /// @notice After the sale is closed, return the unsold `$GAME` allocation to `to`.
    function sweepUnsoldTokens(address to) external onlyOwner nonReentrant {
        if (!closed) revert NotClosed();
        if (to == address(0)) revert BadSetup();
        uint256 amount = token.balanceOf(address(this));
        if (amount == 0) return;
        token.safeTransfer(to, amount);
    }
}
