// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import {IOperatorSet} from "../src/IOperatorSet.sol";

/// @notice A list of operators that answers `AccessSales` in the awkward ways a broken, hostile or stale set could, one
/// answer shape per question (`pick` and `isOperator`), to prove that no answer can stop a renewal and that only a clean
/// answer is believed (docs/next-version/OPERATOR-RENEWALS.md, sections 3 and 9). The words it answers with are set by the
/// test; the shape decides how they are sent.
contract HostileSet {
    /// @notice How the answer is sent.
    enum Shape {
        Clean, // exactly 32 bytes holding the word
        Revert, // reverts
        Burn, // never stops: burns every unit of gas it is given
        Short, // one byte
        Long33, // 33 bytes, the first 32 are the word
        Long64, // 64 bytes, the first 32 are the word
        Mega // one megabyte
    }

    /// @notice The shape of the answer to `pick`.
    Shape public pickShape;
    /// @notice The word `pick` answers with (an address, or anything else a test wants to try).
    uint256 public pickWord;
    /// @notice The shape of the answer to `isOperator`.
    Shape public isShape;
    /// @notice The word `isOperator` answers with (1 for yes, 0 for no, or anything else).
    uint256 public isWord;

    /// @notice Choose the answer to `pick`.
    function setPick(Shape shape, uint256 word) external {
        (pickShape, pickWord) = (shape, word);
    }

    /// @notice Choose the answer to `isOperator`.
    function setIs(Shape shape, uint256 word) external {
        (isShape, isWord) = (shape, word);
    }

    fallback() external {
        if (msg.sig == IOperatorSet.pick.selector) _answer(pickShape, pickWord);
        else if (msg.sig == IOperatorSet.isOperator.selector) _answer(isShape, isWord);
        else revert("unknown");
    }

    function _answer(Shape shape, uint256 word) private pure {
        if (shape == Shape.Revert) revert("hostile");
        if (shape == Shape.Burn) {
            while (true) {}
        }
        uint256 size = shape == Shape.Clean
            ? 32
            : shape == Shape.Short ? 1 : shape == Shape.Long33 ? 33 : shape == Shape.Long64 ? 64 : 1_048_576;
        uint256 from = shape == Shape.Short ? 31 : 0; // a short answer is the last byte of the word
        assembly {
            mstore(0x00, word)
            return(from, size)
        }
    }
}

/// @notice A list that answers by weight: every member has `weight` seats and `pick(seed)` walks the seats. A 2:1 list
/// proves the seam of `IOperatorSet`: the sales contract is unchanged and the round robin follows the weights.
contract WeightedSet is IOperatorSet {
    address[] internal _seats;
    mapping(address => bool) internal _member;

    constructor(address[] memory who, uint8[] memory weight) {
        for (uint256 i; i < who.length; ++i) {
            _member[who[i]] = true;
            for (uint256 w; w < weight[i]; ++w) {
                _seats.push(who[i]);
            }
        }
    }

    /// @inheritdoc IOperatorSet
    function isOperator(address who) external view returns (bool) {
        return _member[who];
    }

    /// @inheritdoc IOperatorSet
    function pick(uint256 seed) external view returns (address) {
        return _seats.length == 0 ? address(0) : _seats[seed % _seats.length];
    }
}
