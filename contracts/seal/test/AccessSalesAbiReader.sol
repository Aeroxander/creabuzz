// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// @notice Reads the function list of a forge artifact, for the tests that hold the whole interface to a rule (no function
/// that moves access, a pin for every function that changes state). Shared so the two lists cannot be read two ways.
abstract contract AccessSalesAbiReader {
    /// @dev The names of every function in a forge artifact, and of those that change state. Forge writes the ABI first and
    /// compact, each function as `{"type":"function","name":"x",...,"stateMutability":"view"}`; a caller should insist on
    /// more than 30 names so a change of format fails loudly instead of reading nothing.
    function _functionNames(string memory artifact)
        internal
        pure
        returns (string[] memory names, string[] memory changes)
    {
        bytes memory j = bytes(artifact);
        bytes memory key = bytes('"type":"function","name":"');
        bytes memory mut = bytes('"stateMutability":"');
        bytes memory stop = bytes('"bytecode"');
        string[] memory all = new string[](256);
        string[] memory chg = new string[](256);
        uint256 count;
        uint256 nChanges;
        for (uint256 i; i + key.length < j.length && count < all.length; ++i) {
            if (j[i] != 0x22) continue;
            if (j[i + 1] == 0x62 && _at(j, i, stop)) break; // the ABI is first; what follows is code and metadata
            if (j[i + 1] != 0x74 || !_at(j, i, key)) continue;
            uint256 start = i + key.length;
            uint256 end = start;
            while (j[end] != 0x22) ++end;
            string memory name = string(_slice(j, start, end));
            all[count++] = name;
            uint256 m = end;
            while (m < j.length && !_at(j, m, mut)) ++m; // the `stateMutability` of this very entry is the next one
            uint256 ms = m + mut.length;
            if (j[ms] != 0x76 && j[ms] != 0x70) chg[nChanges++] = name; // not "view" and not "pure"
            i = m;
        }
        names = new string[](count);
        changes = new string[](nChanges);
        for (uint256 i; i < count; ++i) {
            names[i] = all[i];
        }
        for (uint256 i; i < nChanges; ++i) {
            changes[i] = chg[i];
        }
    }

    function _at(bytes memory j, uint256 i, bytes memory needle) internal pure returns (bool) {
        if (i + needle.length > j.length) return false;
        for (uint256 k; k < needle.length; ++k) {
            if (j[i + k] != needle[k]) return false;
        }
        return true;
    }

    function _slice(bytes memory j, uint256 start, uint256 end) internal pure returns (bytes memory out) {
        out = new bytes(end - start);
        for (uint256 k; k < out.length; ++k) {
            out[k] = j[start + k];
        }
    }

    function _lower(string memory s) internal pure returns (string memory) {
        bytes memory b = bytes(string.concat(s)); // a copy: the caller's string must not change
        for (uint256 i; i < b.length; ++i) {
            if (b[i] >= 0x41 && b[i] <= 0x5a) b[i] = bytes1(uint8(b[i]) + 32);
        }
        return string(b);
    }

    function _contains(string memory hay, string memory needle) internal pure returns (bool) {
        bytes memory h = bytes(hay);
        bytes memory n = bytes(needle);
        if (n.length > h.length) return false;
        for (uint256 i; i + n.length <= h.length; ++i) {
            bool same = true;
            for (uint256 j; j < n.length; ++j) {
                if (h[i + j] != n[j]) {
                    same = false;
                    break;
                }
            }
            if (same) return true;
        }
        return false;
    }

    function _has(string[] memory names, string memory name) internal pure returns (bool) {
        for (uint256 i; i < names.length; ++i) {
            if (keccak256(bytes(names[i])) == keccak256(bytes(name))) return true;
        }
        return false;
    }
}
