//! BLS12-381 points in the EIP-2537 encoding used by EVM precompiles.
//!
//! EIP-2537 encodes a base field element as 64 bytes (16 zero bytes, then the
//! 48-byte big-endian value), a G1 point as `x ‖ y` (128 bytes) and a G2 point
//! as `x.c0 ‖ x.c1 ‖ y.c0 ‖ y.c1` (256 bytes). The point at infinity is all
//! zeros. Seal and blst use the zcash encoding instead, so operator public keys
//! (G2) and released user secret keys (G1) are converted here before they go
//! to `OperatorBond`.

use blst::min_sig::{PublicKey as BlstG2, Signature as BlstG1};
use fastcrypto::groups::bls12381::{G1Element, G2Element};
use fastcrypto::groups::GroupElement;
use fastcrypto::serde_helpers::ToFromByteArray;

use crate::SealedError;

/// EIP-2537 G1 point length.
pub const G1_LENGTH: usize = 128;
/// EIP-2537 G2 point length.
pub const G2_LENGTH: usize = 256;
const FP: usize = 48;
const FP_PADDED: usize = 64;

fn pad(out: &mut [u8], fp: &[u8]) {
    out[FP_PADDED - FP..FP_PADDED].copy_from_slice(fp);
}

fn unpad(fp: &[u8]) -> Result<&[u8], SealedError> {
    if fp[..FP_PADDED - FP].iter().any(|b| *b != 0) {
        return Err(SealedError::InvalidInput(
            "EIP-2537 field element has non-zero padding".into(),
        ));
    }
    Ok(&fp[FP_PADDED - FP..FP_PADDED])
}

/// Encodes a G1 point (a Seal user secret key) for EIP-2537 precompiles.
pub fn g1_to_eip2537(point: &G1Element) -> Result<[u8; G1_LENGTH], SealedError> {
    let mut out = [0u8; G1_LENGTH];
    if *point == G1Element::zero() {
        return Ok(out);
    }
    let raw = BlstG1::uncompress(&point.to_byte_array())
        .map_err(|e| SealedError::InvalidInput(format!("G1 point: {e:?}")))?
        .serialize();
    pad(&mut out[..FP_PADDED], &raw[..FP]);
    pad(&mut out[FP_PADDED..], &raw[FP..]);
    Ok(out)
}

/// Converts a compressed (48-byte, zcash encoding) G1 point, such as a user
/// secret key copied out of a key server response, to EIP-2537.
pub fn g1_compressed_to_eip2537(compressed: &[u8]) -> Result<[u8; G1_LENGTH], SealedError> {
    let bytes: [u8; 48] = compressed
        .try_into()
        .map_err(|_| SealedError::InvalidInput("compressed G1 point must be 48 bytes".into()))?;
    let point = G1Element::from_byte_array(&bytes)
        .map_err(|e| SealedError::InvalidInput(format!("G1 point: {e}")))?;
    g1_to_eip2537(&point)
}

/// Encodes a G2 point (an operator's master public key) for EIP-2537 precompiles.
pub fn g2_to_eip2537(point: &G2Element) -> Result<[u8; G2_LENGTH], SealedError> {
    let mut out = [0u8; G2_LENGTH];
    if *point == G2Element::zero() {
        return Ok(out);
    }
    // zcash order: x.c1 ‖ x.c0 ‖ y.c1 ‖ y.c0.
    let raw = BlstG2::uncompress(&point.to_byte_array())
        .map_err(|e| SealedError::InvalidInput(format!("G2 point: {e:?}")))?
        .serialize();
    for (slot, src) in [1usize, 0, 3, 2].into_iter().enumerate() {
        pad(
            &mut out[slot * FP_PADDED..(slot + 1) * FP_PADDED],
            &raw[src * FP..(src + 1) * FP],
        );
    }
    Ok(out)
}

/// Decodes an EIP-2537 G2 point, checking it is on the curve and in the subgroup.
pub fn g2_from_eip2537(bytes: &[u8]) -> Result<G2Element, SealedError> {
    if bytes.len() != G2_LENGTH {
        return Err(SealedError::InvalidInput(format!(
            "EIP-2537 G2 point must be {G2_LENGTH} bytes"
        )));
    }
    if bytes.iter().all(|b| *b == 0) {
        return Ok(G2Element::zero());
    }
    let mut raw = [0u8; 4 * FP];
    for (slot, dst) in [1usize, 0, 3, 2].into_iter().enumerate() {
        raw[dst * FP..(dst + 1) * FP]
            .copy_from_slice(unpad(&bytes[slot * FP_PADDED..(slot + 1) * FP_PADDED])?);
    }
    let point = BlstG2::deserialize(&raw)
        .map_err(|e| SealedError::InvalidInput(format!("G2 point: {e:?}")))?;
    point
        .validate()
        .map_err(|e| SealedError::InvalidInput(format!("G2 point: {e:?}")))?;
    G2Element::from_byte_array(&point.compress())
        .map_err(|e| SealedError::InvalidInput(format!("G2 point: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::seal::ibe;

    #[test]
    fn generator_encodings_match_eip2537() {
        // Generators as printed in EIP-2537.
        let g1 = g1_to_eip2537(&G1Element::generator()).expect("g1");
        assert_eq!(
            hex::encode(&g1[16..64]),
            "17f1d3a73197d7942695638c4fa9ac0fc3688c4f9774b905a14e3a3f171bac586c55e83ff97a1aeffb3af00adb22c6bb"
        );
        let g2 = g2_to_eip2537(&G2Element::generator()).expect("g2");
        assert_eq!(
            hex::encode(&g2[16..64]),
            "024aa2b2f08f0a91260805272dc51051c6e47ad4fa403b02b4510b647ae3d1770bac0326a805bbefd48056c8c121bdb8"
        );
        assert_eq!(
            hex::encode(&g2[80..128]),
            "13e02b6052719f607dacd3a088274f65596bd0d09920b61ab5da61bbdc7f5049334cf11213945d57e5ac7d055d042b7e"
        );
    }

    #[test]
    fn g2_round_trips_and_rejects_junk() {
        let (_, pk) = ibe::generate_key_pair(&mut rand::thread_rng());
        let enc = g2_to_eip2537(&pk).expect("encode");
        assert_eq!(g2_from_eip2537(&enc).expect("decode"), pk);
        assert_eq!(
            g2_from_eip2537(&[0u8; G2_LENGTH]).expect("infinity"),
            G2Element::zero()
        );
        let mut bad = enc;
        bad[0] = 1;
        assert!(g2_from_eip2537(&bad).is_err());
        let mut off_curve = enc;
        off_curve[255] ^= 1;
        assert!(g2_from_eip2537(&off_curve).is_err());
        assert!(g2_from_eip2537(&enc[..255]).is_err());
    }
}
