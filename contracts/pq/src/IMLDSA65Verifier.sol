// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// The ML-DSA-65 verifier an account calls: ZKNOX_dilithium65 (vendor/ethdilithium), or any contract with its behaviour.
/// FIPS 204 ML-DSA.Verify, the pure variant (not HashML-DSA): `message` is the message itself and `ctx` the context string.
/// `key` is the public key in the verifier's own on-chain form (for ZKNOX_dilithium65 the 38,112-byte expanded key,
/// js/pqaccount/mldsa.js expandKey); the account binds it by keccak256 and the verifier checks its shape.
/// It returns true only for a valid signature; for anything else it returns false or reverts.
interface IMLDSA65Verifier {
    function verify(bytes calldata key, bytes calldata message, bytes calldata signature, bytes calldata ctx) external view returns (bool);
}
