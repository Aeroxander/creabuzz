//! Bench-only exports of `buzz-sealed` for the browser: seal a period key to key servers, and open one with the servers'
//! secret keys (the pairing route). Plain bytes in, plain bytes out. See `scripts/seal-bench-wasm.sh`.

use std::collections::HashMap;

use buzz_sealed::seal::ibe::{PublicKey, UserSecretKey};
use buzz_sealed::{
    header_from_base64, header_to_base64, open_content, paywall_namespace, plan_content_id,
    seal_content, ObjectID, Operator,
};
use fastcrypto::serde_helpers::ToFromByteArray;
use wasm_bindgen::prelude::*;

/// A sealed period key: the header as base64 and the locked box.
#[wasm_bindgen]
pub struct Sealed {
    header: String,
    boxed: Vec<u8>,
}

#[wasm_bindgen]
impl Sealed {
    /// The header, base64 of its BCS bytes.
    #[wasm_bindgen(getter)]
    pub fn header(&self) -> String {
        self.header.clone()
    }

    /// The locked box, 48 bytes.
    #[wasm_bindgen(getter)]
    pub fn boxed(&self) -> Vec<u8> {
        self.boxed.clone()
    }
}

fn fail(text: &str) -> JsError {
    JsError::new(text)
}

fn ids(bytes: &[u8]) -> Result<Vec<ObjectID>, JsError> {
    if bytes.is_empty() || bytes.len() % 32 != 0 {
        return Err(fail("server ids are 32 bytes each"));
    }
    bytes
        .chunks(32)
        .map(|c| ObjectID::from_bytes(c).map_err(|_| fail("server id")))
        .collect()
}

fn public_keys(bytes: &[u8]) -> Result<Vec<PublicKey>, JsError> {
    if bytes.is_empty() || bytes.len() % 96 != 0 {
        return Err(fail("server keys are 96 bytes each"));
    }
    bytes
        .chunks(96)
        .map(|c| {
            let array: [u8; 96] = c.try_into().map_err(|_| fail("server key"))?;
            PublicKey::from_byte_array(&array).map_err(|_| fail("server key is not a point"))
        })
        .collect()
}

/// Seals `period_key` to the servers: any `threshold` of them can give it back.
#[wasm_bindgen]
pub fn seal_period_key(
    chain_id: u32,
    access: &[u8],
    plan: &[u8],
    period: u32,
    server_ids: &[u8],
    server_keys: &[u8],
    threshold: u8,
    period_key: &[u8],
) -> Result<Sealed, JsError> {
    let access: [u8; 20] = access.try_into().map_err(|_| fail("access is 20 bytes"))?;
    let plan: [u8; 32] = plan.try_into().map_err(|_| fail("plan is 32 bytes"))?;
    let operators: Vec<Operator> = ids(server_ids)?
        .into_iter()
        .zip(public_keys(server_keys)?)
        .map(|(id, public_key)| Operator { id, public_key })
        .collect();
    let namespace = paywall_namespace(u64::from(chain_id), &access);
    let sealed = seal_content(
        namespace,
        plan_content_id(&plan, period),
        &operators,
        threshold,
        period_key,
    )
    .map_err(|e| fail(&e.to_string()))?;
    Ok(Sealed {
        header: header_to_base64(&sealed.header).map_err(|e| fail(&e.to_string()))?,
        boxed: sealed.ciphertext,
    })
}

/// Opens a sealed period key with the servers' secret keys for its identity (48 bytes each, in the order of `server_ids`).
#[wasm_bindgen]
pub fn open_with_user_keys(
    header_base64: &str,
    boxed: &[u8],
    server_ids: &[u8],
    user_keys: &[u8],
) -> Result<Vec<u8>, JsError> {
    let header = header_from_base64(header_base64).map_err(|e| fail(&e.to_string()))?;
    if user_keys.len() % 48 != 0 {
        return Err(fail("secret keys are 48 bytes each"));
    }
    let keys: HashMap<ObjectID, UserSecretKey> = ids(server_ids)?
        .into_iter()
        .zip(user_keys.chunks(48))
        .map(|(id, c)| {
            let array: [u8; 48] = c.try_into().map_err(|_| fail("secret key"))?;
            let key = UserSecretKey::from_byte_array(&array).map_err(|_| fail("not a point"))?;
            Ok((id, key))
        })
        .collect::<Result<_, JsError>>()?;
    open_content(&header, boxed, keys, None).map_err(|e| fail(&e.to_string()))
}
