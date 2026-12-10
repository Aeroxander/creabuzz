// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {shake256Fast} from "ethdilithium/ZKNOX_shake_fast.sol";

/// The key registry: the only way a key hash becomes usable in a PQAccount (docs/pq-accounts/SPEC.md, Keys).
///
/// The verifier reads a 38,112-byte EXPANDED key and checks only its length, and an account binds a key by the hash of
/// those bytes. Left there, the hash of bytes that are no key at all could be enrolled, and for some such bytes (all
/// zeros, for one) anyone can make a signature that verifies. So an account enrolls a key hash only if this registry
/// has computed it: `register` takes the 1,952-byte FIPS 204 public key (rho || t1), derives the expanded key ON CHAIN
/// (A_hat = ExpandA(rho), NTT(t1 * 2^13), tr = SHAKE256(pk, 64); FIPS 204 Algorithms 32, 30, 41 and 22), and records
/// keccak256 of the result. A registered hash is therefore the hash of the expansion of a well-formed public key, with
/// the matrix the standard derives from rho, and with no all-zero t1 polynomial (with t1 = 0 the verification equation
/// no longer involves a secret, and anyone can sign).
///
/// WHAT THIS DOES NOT SHOW: that the key was generated honestly, that its secret is held by the person registering it
/// or by anyone, or that it is held by only one party. A t1 chosen on purpose instead of computed from a secret can
/// still be weak. Registration is permissionless, permanent, gives nobody any authority, and costs its caller the gas.
contract PQKeyRegistry {
    uint256 internal constant PUBLIC_KEY_BYTES = 1952;
    uint256 internal constant EXPANDED_KEY_BYTES = 38112;
    /// keccak256 of the Keccak-f[1600] helper's runtime (the verifier pins the same one)
    bytes32 internal constant F1600_CODEHASH = 0x4afb4435879cdf8e50474c7aab2bc3a679caed432550ad6dba64f509309a817b;

    address public immutable F1600;
    mapping(bytes32 => bool) public isRegistered;

    /// The public key itself, so that anyone can check signatures and the expansion without trusting this chain.
    event KeyRegistered(bytes32 indexed keyHash, bytes publicKey);

    error BadHelper();
    error BadKeyLength();
    error DegenerateKey();
    error HelperCallFailed_();

    constructor(address helper) {
        if (helper.codehash != F1600_CODEHASH) revert BadHelper();
        F1600 = helper;
    }

    /// Derive the expanded key of `publicKey` and record its hash. Registering a key twice changes nothing.
    function register(bytes calldata publicKey) external returns (bytes32 keyHash) {
        keyHash = keccak256(expand(publicKey));
        if (!isRegistered[keyHash]) {
            isRegistered[keyHash] = true;
            emit KeyRegistered(keyHash, publicKey);
        }
    }

    /// The hash an account stores for `publicKey`.
    function keyHashOf(bytes calldata publicKey) external view returns (bytes32) {
        return keccak256(expand(publicKey));
    }

    /// The expanded key: 36 polynomials (30 of A_hat, row by row, then 6 of NTT(t1 * 2^13)), each a length word (32)
    /// and 32 words of eight 32-bit coefficients, lowest index in the lowest bits; then a length word (64) and tr.
    function expand(bytes calldata publicKey) public view returns (bytes memory out) {
        if (publicKey.length != PUBLIC_KEY_BYTES) revert BadKeyLength();
        address helper = F1600;
        if (helper.codehash != F1600_CODEHASH) revert BadHelper();
        // an all-zero t1 polynomial (320 bytes, ten words) is refused before any work is done
        uint256 failed; // 1: the helper call failed, 2: an all-zero t1 polynomial
        assembly ("memory-safe") {
            for { let i := 0 } lt(i, 6) { i := add(i, 1) } {
                let src := add(add(publicKey.offset, 32), mul(i, 320))
                let nz := 0
                for { let w := 0 } lt(w, 320) { w := add(w, 32) } { nz := or(nz, calldataload(add(src, w))) }
                if iszero(nz) { failed := 2 }
            }
        }
        if (failed != 0) revert DegenerateKey();
        out = new bytes(EXPANDED_KEY_BYTES);

        // ---- A_hat[r][c] = RejNTTPoly(rho || c || r), SHAKE128 (rate 168 bytes = 21 lanes) ---------------------------
        {
            uint256[25] memory st;
            uint256[4] memory rho; // rho as four little-endian 64-bit lanes
            for (uint256 j = 0; j < 4; j++) {
                uint256 lane;
                for (uint256 b = 0; b < 8; b++) lane |= uint256(uint8(publicKey[8 * j + b])) << (8 * b);
                rho[j] = lane;
            }
            assembly ("memory-safe") {
                for { let f := 0 } lt(f, 30) { f := add(f, 1) } {
                    for { let i := 0 } lt(i, 800) { i := add(i, 32) } { mstore(add(st, i), 0) }
                    mstore(st, mload(rho))
                    mstore(add(st, 32), mload(add(rho, 32)))
                    mstore(add(st, 64), mload(add(rho, 64)))
                    mstore(add(st, 96), mload(add(rho, 96)))
                    // bytes 32, 33: the column then the row; byte 34: the SHAKE suffix 0x1f; byte 167: 0x80
                    mstore(add(st, 128), or(or(mod(f, 5), shl(8, div(f, 5))), shl(16, 0x1f)))
                    mstore(add(st, 640), shl(63, 1))
                    let p := add(add(out, 32), mul(f, 1056))
                    mstore(p, 32)
                    let dst := add(p, 32)
                    let n := 0
                    let w := 0
                    for {} lt(n, 256) {} {
                        // (two statements: Yul evaluates arguments right to left)
                        let ok := staticcall(gas(), helper, st, 800, st, 800)
                        if iszero(and(ok, eq(returndatasize(), 800))) {
                            failed := 1
                            break
                        }
                        // one block is 56 three-byte candidates; three lanes hold eight of them
                        for { let j := 0 } and(lt(j, 672), lt(n, 256)) { j := add(j, 96) } {
                            let v := or(or(mload(add(st, j)), shl(64, mload(add(st, add(j, 32))))), shl(128, mload(add(st, add(j, 64)))))
                            for { let i := 0 } and(lt(i, 192), lt(n, 256)) { i := add(i, 24) } {
                                let cnd := and(shr(i, v), 0x7fffff)
                                if lt(cnd, 8380417) {
                                    w := or(w, shl(shl(5, and(n, 7)), cnd))
                                    if eq(and(n, 7), 7) {
                                        mstore(add(dst, shl(2, and(n, not(7)))), w)
                                        w := 0
                                    }
                                    n := add(n, 1)
                                }
                            }
                        }
                    }
                    if failed { break }
                }
            }
        }
        if (failed != 0) revert HelperCallFailed_();

        // ---- NTT(t1 * 2^13): t1 is six polynomials of 256 ten-bit coefficients, bit-packed little-endian --------------
        {
            uint256[256] memory z; // zetas[k] = 1753^brv8(k) mod q
            uint256 pw = 1;
            for (uint256 i = 0; i < 256; i++) {
                uint256 r = 0;
                for (uint256 b = 0; b < 8; b++) r |= ((i >> b) & 1) << (7 - b);
                z[r] = pw;
                pw = mulmod(pw, 1753, 8380417);
            }
            uint256[256] memory a;
            assembly ("memory-safe") {
                let Q := 8380417
                for { let t := 0 } lt(t, 6) { t := add(t, 1) } {
                    let src := add(add(publicKey.offset, 32), mul(t, 320))
                    for { let g := 0 } lt(g, 64) { g := add(g, 1) } {
                        let wd := calldataload(add(src, mul(g, 5)))
                        let v := or(or(or(byte(0, wd), shl(8, byte(1, wd))), or(shl(16, byte(2, wd)), shl(24, byte(3, wd)))), shl(32, byte(4, wd)))
                        let q := add(a, shl(7, g))
                        mstore(q, shl(13, and(v, 0x3ff)))
                        mstore(add(q, 32), shl(13, and(shr(10, v), 0x3ff)))
                        mstore(add(q, 64), shl(13, and(shr(20, v), 0x3ff)))
                        mstore(add(q, 96), shl(13, and(shr(30, v), 0x3ff)))
                    }
                    // FIPS 204 Algorithm 41
                    let m := 0
                    for { let len := 128 } gt(len, 0) { len := shr(1, len) } {
                        for { let start := 0 } lt(start, 256) { start := add(start, shl(1, len)) } {
                            m := add(m, 1)
                            let zeta := mload(add(z, shl(5, m)))
                            for { let j := start } lt(j, add(start, len)) { j := add(j, 1) } {
                                let pj := add(a, shl(5, j))
                                let pk := add(pj, shl(5, len))
                                let x := mulmod(zeta, mload(pk), Q)
                                let aj := mload(pj)
                                mstore(pk, addmod(aj, sub(Q, x), Q))
                                mstore(pj, addmod(aj, x, Q))
                            }
                        }
                    }
                    let p := add(add(out, 32), mul(add(30, t), 1056))
                    mstore(p, 32)
                    for { let wi := 0 } lt(wi, 32) { wi := add(wi, 1) } {
                        let q := add(a, shl(8, wi))
                        let w := 0
                        for { let k := 0 } lt(k, 8) { k := add(k, 1) } { w := or(w, shl(shl(5, k), mload(add(q, shl(5, k))))) }
                        mstore(add(add(p, 32), shl(5, wi)), w)
                    }
                }
            }
        }

        // ---- tr = SHAKE256(pk, 64) -----------------------------------------------------------------------------------
        bytes memory tr = shake256Fast(publicKey, 64, helper);
        assembly ("memory-safe") {
            let p := add(add(out, 32), mul(36, 1056))
            mstore(p, 64)
            mstore(add(p, 32), mload(add(tr, 32)))
            mstore(add(p, 64), mload(add(tr, 64)))
        }
    }
}
