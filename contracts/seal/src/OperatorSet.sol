// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

import {Ownable, Ownable2Step} from "oz5/access/Ownable2Step.sol";
import {IOperatorSet} from "./IOperatorSet.sol";

/// @title OperatorSet
/// @notice The launch list of renewal operators (docs/next-version/OPERATOR-RENEWALS.md, section 3): at most 32 addresses
/// the platform's key curates, every one with the same weight. `AccessSales` asks it who goes first for a subscription
/// (`pick`) and whether a caller is on the list (`isOperator`), and nothing else: the list is replaced by a
/// stake-weighted one later by pointing `AccessSales` at another contract, with the sales contract unchanged.
///
/// Every change waits `DELAY` (14 days) and only the owner can start, cancel or apply it. Nobody can be removed at once: a
/// bad operator can only earn its slice of the platform's own part, never touch a buyer or a creator. The moment a change
/// lands reshuffles who goes first for many subscriptions at once, so only the owner may choose that moment (an applicable
/// change that anyone could apply would let the operator that gains from it apply it and then pull what it now owns).
/// @dev `pick` is `list[seed % length]`, so over any `length` consecutive seeds each member is returned once. Removing a
/// member swaps the last one into its place and pops, so a removal also moves one other member's index.
contract OperatorSet is IOperatorSet, Ownable2Step {
    /// @notice The most members the list may hold, so `pick` and `members` stay far under their gas caps.
    uint8 public constant MAX_OPERATORS = 32;
    /// @notice How long a queued change waits before the owner can apply it.
    uint64 public constant DELAY = 14 days;

    /// @notice A change that waits: add (true) or remove (false), and when it may be applied. `due` is zero when none waits.
    struct Change {
        bool add;
        uint64 due;
    }

    /// @notice The change waiting for an address.
    mapping(address operator => Change) public changeOf;

    address[] private _list;
    /// @dev Index plus one; zero means not a member.
    mapping(address operator => uint256) private _slot;

    /// @notice A change was queued (or replaced, which restarts the notice).
    event ChangeQueued(address indexed operator, bool add, uint64 due);
    /// @notice A waiting change was cancelled.
    event ChangeCancelled(address indexed operator);
    /// @notice `operator` joined the list.
    event OperatorAdded(address indexed operator);
    /// @notice `operator` left the list.
    event OperatorRemoved(address indexed operator);

    /// @notice The zero address cannot be a member.
    error BadAddress();
    /// @notice The address is on the list already.
    error AlreadyMember();
    /// @notice The address is not on the list.
    error NotMember();
    /// @notice No change waits for this address.
    error NothingPending();
    /// @notice The notice has not run out.
    error NotYet();
    /// @notice The list already holds `MAX_OPERATORS`.
    error TooMany();

    /// @param owner_ The platform's key: the only one that may queue, cancel and apply changes.
    constructor(address owner_) Ownable(owner_) {}

    /// @notice Queue adding or removing `operator`. It can be applied after `DELAY`. A newer change for the same address
    /// replaces the older one and restarts the notice. Only the owner.
    /// @param operator The address to add or remove; not zero.
    /// @param add True to add it, false to remove it.
    function queue(address operator, bool add) external onlyOwner {
        if (operator == address(0)) revert BadAddress();
        _requireFit(operator, add);
        uint64 due = uint64(block.timestamp) + DELAY;
        changeOf[operator] = Change(add, due);
        emit ChangeQueued(operator, add, due);
    }

    /// @notice Drop the change waiting for `operator`. Only the owner.
    /// @param operator The address whose change is dropped.
    function cancel(address operator) external onlyOwner {
        if (changeOf[operator].due == 0) revert NothingPending();
        delete changeOf[operator];
        emit ChangeCancelled(operator);
    }

    /// @notice Make the waiting change for `operator` happen, once its notice has run out. Membership is checked again, and
    /// an add is refused when the list is full. Only the owner. (Named `applyChange` because `apply` is a reserved word.)
    /// @param operator The address whose change is applied.
    function applyChange(address operator) external onlyOwner {
        Change memory c = changeOf[operator];
        if (c.due == 0) revert NothingPending();
        if (block.timestamp < c.due) revert NotYet();
        _requireFit(operator, c.add);
        delete changeOf[operator];
        if (c.add) {
            if (_list.length >= MAX_OPERATORS) revert TooMany();
            _list.push(operator);
            _slot[operator] = _list.length;
            emit OperatorAdded(operator);
        } else {
            uint256 i = _slot[operator] - 1;
            address last = _list[_list.length - 1];
            _list[i] = last;
            _slot[last] = i + 1;
            _list.pop();
            delete _slot[operator];
            emit OperatorRemoved(operator);
        }
    }

    /// @notice Everyone on the list, in the order `pick` walks.
    /// @return The members.
    function members() external view returns (address[] memory) {
        return _list;
    }

    /// @inheritdoc IOperatorSet
    function isOperator(address who) external view returns (bool) {
        return _slot[who] != 0;
    }

    /// @inheritdoc IOperatorSet
    function pick(uint256 seed) external view returns (address) {
        uint256 n = _list.length;
        return n == 0 ? address(0) : _list[seed % n];
    }

    /// @dev An add needs a non-member, a removal a member.
    function _requireFit(address operator, bool add) private view {
        bool member = _slot[operator] != 0;
        if (add && member) revert AlreadyMember();
        if (!add && !member) revert NotMember();
    }
}
