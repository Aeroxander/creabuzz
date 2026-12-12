// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

// What `AccessOrders` (signed buys) and `AccessSales` (the sale) share: the four kinds of buy and the one struct that carries
// a buy from the first to the second (docs/next-version/OPERATOR-RENEWALS.md, section 6).

/// @dev `Purchase.kind`: one post (`number`, `to`).
uint8 constant KIND_ITEM = 1;
/// @dev `Purchase.kind`: a pass (`scope`, `to`).
uint8 constant KIND_PASS = 2;
/// @dev `Purchase.kind`: a subscription for the payer (`to` is the payer).
uint8 constant KIND_SUBSCRIBE = 3;
/// @dev `Purchase.kind`: months of a subscription for `to` (`months`).
uint8 constant KIND_GIFT = 4;

/// @notice One buy, as `AccessOrders` hands it to `AccessSales.buyFor` after the buyer signed it. The fields a kind does not
/// use are zero (`AccessOrders` insists on it).
struct Purchase {
    /// @dev `KIND_ITEM`, `KIND_PASS`, `KIND_SUBSCRIBE` or `KIND_GIFT`.
    uint8 kind;
    /// @dev The plan's Launcher key.
    bytes32 plan;
    /// @dev The post, for an item.
    uint32 number;
    /// @dev What a pass reaches (0 to 2, as `AccessSales.Scope`), for a pass.
    uint8 scope;
    /// @dev Months, 1 to 12, for a gift.
    uint8 months;
    /// @dev Who gets it. For a subscription, the payer.
    address to;
    /// @dev The most the payer will pay (per month for a gift or a subscription).
    uint256 maxPrice;
    /// @dev The most the platform, key and storage parts may add up to, in basis points.
    uint16 maxCutBps;
}
