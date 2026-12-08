// SPDX-License-Identifier: MIT
pragma solidity 0.8.37;

/// @notice The hash tree over a file's 1,024-byte chunks, as `StorageNetwork` checks it: a leaf is the hash of a zero byte
/// and the chunk, a node is the hash of a one byte and its two children, and the leaves are padded with zeros up to the
/// next power of two. A deal keeps that root hashed with the file's length. The client library builds the same tree.
library ChunkTree {
    uint256 internal constant CHUNK = 1024;

    function chunks(bytes memory file) internal pure returns (uint256) {
        return (file.length + CHUNK - 1) / CHUNK;
    }

    function chunkOf(bytes memory file, uint256 index) internal pure returns (bytes memory out) {
        uint256 from = index * CHUNK;
        uint256 len = file.length - from < CHUNK ? file.length - from : CHUNK;
        out = new bytes(len);
        for (uint256 i; i < len; ++i) {
            out[i] = file[from + i];
        }
    }

    function _width(uint256 n) private pure returns (uint256 w) {
        w = 1;
        while (w < n) w <<= 1;
    }

    function _leaves(bytes memory file) private pure returns (bytes32[] memory level) {
        uint256 n = chunks(file);
        level = new bytes32[](_width(n));
        for (uint256 i; i < n; ++i) {
            level[i] = keccak256(abi.encodePacked(bytes1(0x00), chunkOf(file, i)));
        }
    }

    function rootOf(bytes memory file) internal pure returns (bytes32) {
        bytes32[] memory level = _leaves(file);
        while (level.length > 1) {
            bytes32[] memory up = new bytes32[](level.length / 2);
            for (uint256 i; i < up.length; ++i) {
                up[i] = keccak256(abi.encodePacked(bytes1(0x01), level[2 * i], level[2 * i + 1]));
            }
            level = up;
        }
        return level[0];
    }

    /// @dev The root a deal keeps for this file: its length and the tree's root hashed together.
    function dealRootOf(bytes memory file) internal pure returns (bytes32) {
        // forge-lint: disable-next-line(unsafe-typecast)
        return keccak256(abi.encodePacked(bytes1(0x02), uint64(file.length), rootOf(file)));
    }

    function pathOf(bytes memory file, uint256 index) internal pure returns (bytes32[] memory path) {
        bytes32[] memory level = _leaves(file);
        uint256 depth;
        for (uint256 w = level.length; w > 1; w >>= 1) {
            ++depth;
        }
        path = new bytes32[](depth);
        for (uint256 d; d < depth; ++d) {
            path[d] = level[index ^ 1];
            bytes32[] memory up = new bytes32[](level.length / 2);
            for (uint256 i; i < up.length; ++i) {
                up[i] = keccak256(abi.encodePacked(bytes1(0x01), level[2 * i], level[2 * i + 1]));
            }
            level = up;
            index >>= 1;
        }
    }

    /// @dev `size` bytes that differ for every `salt`.
    function fileOf(uint256 size, uint256 salt) internal pure returns (bytes memory file) {
        file = new bytes(size);
        bytes32 word;
        for (uint256 i; i < size; ++i) {
            if (i % 32 == 0) word = keccak256(abi.encode(salt, i));
            file[i] = word[i % 32];
        }
    }
}
