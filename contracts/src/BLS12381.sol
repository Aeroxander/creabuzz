// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// @title BLS12381
/// @notice Hash-to-curve and pairing checks on BLS12-381 with the EIP-2537
/// precompiles (Pectra / Prague and later).
/// @dev Points use the EIP-2537 encoding: an Fp element is 64 bytes (16 zero
/// bytes, then 48 bytes big-endian); G1 is x ‖ y (128 bytes); G2 is
/// x.c0 ‖ x.c1 ‖ y.c0 ‖ y.c1 (256 bytes). Rust converts Seal's encoding with
/// `buzz_sealed::evm`.
library BLS12381 {
    address private constant G1_ADD = address(0x0b);
    address private constant G2_MSM = address(0x0e);
    address private constant PAIRING_CHECK = address(0x0f);
    address private constant MAP_FP_TO_G1 = address(0x10);
    address private constant MODEXP = address(0x05);

    uint256 internal constant G1_LENGTH = 128;
    uint256 internal constant G2_LENGTH = 256;

    /// @dev The base field modulus p, left-padded to 64 bytes.
    bytes private constant P =
        hex"000000000000000000000000000000001a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaab";

    /// @dev Negated G2 generator, so e(a, -g2) * e(b, pk) == 1 checks e(a, g2) == e(b, pk).
    bytes private constant NEG_G2 =
        hex"00000000000000000000000000000000024aa2b2f08f0a91260805272dc51051c6e47ad4fa403b02b4510b647ae3d1770bac0326a805bbefd48056c8c121bdb80000000000000000000000000000000013e02b6052719f607dacd3a088274f65596bd0d09920b61ab5da61bbdc7f5049334cf11213945d57e5ac7d055d042b7e000000000000000000000000000000000d1b3cc2c7027888be51d9ef691d77bcb679afda66c73f17f9ee3837a55024f78c71363275a75d75d86bab79f74782aa0000000000000000000000000000000013fa4d4a0ad8b1ce186ed5061789213d993923066dddaf1040bc3ff59f825c78df74f2d75467e25e0f55f8a00fa030ed";

    error PrecompileFailed(address precompile);
    error BadLength();

    /// @notice RFC 9380 hash_to_curve for G1 with suite BLS12381G1_XMD:SHA-256_SSWU_RO_.
    /// @dev MAP_FP_TO_G1 maps and clears the cofactor, and clearing is linear,
    /// so map(u0) + map(u1) equals clear_cofactor(map(u0) + map(u1)) from the RFC.
    function hashToG1(bytes memory message, bytes memory dst)
        internal
        view
        returns (bytes memory)
    {
        bytes memory uniform = expandMessageXmd(message, dst, 128);
        bytes memory q0 = _mapToG1(_reduce(uniform, 0));
        bytes memory q1 = _mapToG1(_reduce(uniform, 64));
        return _call(G1_ADD, bytes.concat(q0, q1), G1_LENGTH);
    }

    /// @notice RFC 9380 expand_message_xmd with SHA-256.
    function expandMessageXmd(bytes memory message, bytes memory dst, uint16 lenInBytes)
        internal
        pure
        returns (bytes memory out)
    {
        require(dst.length <= 255, "dst too long");
        uint256 ell = (uint256(lenInBytes) + 31) / 32;
        require(ell <= 255, "len too long");
        bytes memory dstPrime = bytes.concat(dst, bytes1(uint8(dst.length)));
        bytes32 b0 = sha256(
            bytes.concat(new bytes(64), message, bytes2(lenInBytes), bytes1(0), dstPrime)
        );
        bytes32 bi = sha256(bytes.concat(b0, bytes1(0x01), dstPrime));
        out = bytes.concat(bi);
        for (uint256 i = 2; i <= ell; i++) {
            bi = sha256(bytes.concat(b0 ^ bi, bytes1(uint8(i)), dstPrime));
            out = bytes.concat(out, bi);
        }
        assembly {
            mstore(out, lenInBytes)
        }
    }

    /// @notice True when e(a1, g2) == e(b1, b2): checks a Seal user secret
    /// key a1 = s·H(id) against b1 = H(id) and master public key b2 = s·g2.
    /// @dev The precompile rejects points off the curve or outside the subgroup.
    function pairingMatches(bytes memory a1, bytes memory b1, bytes memory b2)
        internal
        view
        returns (bool)
    {
        if (a1.length != G1_LENGTH || b1.length != G1_LENGTH || b2.length != G2_LENGTH) {
            revert BadLength();
        }
        bytes memory out = _call(PAIRING_CHECK, bytes.concat(a1, NEG_G2, b1, b2), 32);
        return uint256(bytes32(out)) == 1;
    }

    /// @notice Reverts unless `point` is a G2 point on the curve, in the
    /// prime-order subgroup and not the point at infinity.
    /// @dev G2MSM performs the subgroup check; multiplying by 1 is the cheapest call.
    function requireValidG2(bytes memory point) internal view {
        if (point.length != G2_LENGTH) revert BadLength();
        bool allZero = true;
        for (uint256 i = 0; i < G2_LENGTH; i += 32) {
            bytes32 word;
            assembly {
                word := mload(add(add(point, 32), i))
            }
            if (word != bytes32(0)) {
                allZero = false;
                break;
            }
        }
        require(!allZero, "infinity");
        _call(G2_MSM, bytes.concat(point, bytes32(uint256(1))), G2_LENGTH);
    }

    function _reduce(bytes memory uniform, uint256 offset)
        private
        view
        returns (bytes memory)
    {
        bytes memory chunk = new bytes(64);
        for (uint256 i = 0; i < 64; i++) {
            chunk[i] = uniform[offset + i];
        }
        // MODEXP(base = chunk, exponent = 1, modulus = p) = chunk mod p, 64 bytes.
        return _call(
            MODEXP,
            bytes.concat(bytes32(uint256(64)), bytes32(uint256(1)), bytes32(uint256(64)), chunk, hex"01", P),
            64
        );
    }

    function _mapToG1(bytes memory fp) private view returns (bytes memory) {
        return _call(MAP_FP_TO_G1, fp, G1_LENGTH);
    }

    function _call(address precompile, bytes memory input, uint256 outLength)
        private
        view
        returns (bytes memory out)
    {
        bool ok;
        (ok, out) = precompile.staticcall(input);
        if (!ok || out.length != outLength) revert PrecompileFailed(precompile);
    }
}
