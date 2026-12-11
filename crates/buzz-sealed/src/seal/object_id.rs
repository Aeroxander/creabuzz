// Copyright (c) 2026 Creabuzz contributors
// SPDX-License-Identifier: Apache-2.0

//! A 32-byte identifier standing in for `sui_sdk_types::Address`.
//!
//! Upstream Seal names packages and key servers with Sui object ids. Creabuzz
//! has no Sui dependency, so this type reproduces exactly the parts of that API
//! the vendored code uses. Serialization matches upstream: a bare 32-byte array
//! in binary formats (BCS), and a `0x`-prefixed hex string in human-readable
//! formats, so upstream test vectors decode unchanged.

use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;
use std::str::FromStr;

/// A 32-byte identifier for a key server or an identity namespace.
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct ObjectID([u8; 32]);

impl ObjectID {
    /// Length in bytes.
    pub const LENGTH: usize = 32;

    /// Wraps 32 raw bytes.
    pub const fn new(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }

    /// Borrows the raw bytes.
    pub fn inner(&self) -> &[u8; 32] {
        &self.0
    }

    /// Returns the raw bytes.
    pub fn into_inner(self) -> [u8; 32] {
        self.0
    }

    /// Returns the raw bytes (alias kept for upstream test code).
    pub fn into_bytes(self) -> [u8; 32] {
        self.0
    }

    /// Borrows the raw bytes as a slice.
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }

    /// Builds an id from a slice that must be exactly 32 bytes long.
    pub fn from_bytes(bytes: impl AsRef<[u8]>) -> Result<Self, ObjectIdError> {
        let bytes: [u8; 32] = bytes
            .as_ref()
            .try_into()
            .map_err(|_| ObjectIdError::Length)?;
        Ok(Self(bytes))
    }

    /// A uniformly random id.
    pub fn random() -> Self {
        Self(rand::random())
    }
}

/// Error parsing an [`ObjectID`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ObjectIdError {
    /// Input was not exactly 32 bytes.
    Length,
    /// Input was not valid hex.
    Hex,
}

impl fmt::Display for ObjectIdError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Length => f.write_str("object id must be 32 bytes"),
            Self::Hex => f.write_str("object id must be hex"),
        }
    }
}

impl std::error::Error for ObjectIdError {}

impl FromStr for ObjectID {
    type Err = ObjectIdError;

    /// Parses `0x`-prefixed or bare hex. Short input is left-padded with
    /// zeros, as Sui addresses are (`0x2` is a valid id).
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let s = s.strip_prefix("0x").unwrap_or(s);
        if s.is_empty() || s.len() > 64 {
            return Err(ObjectIdError::Length);
        }
        let padded = format!("{s:0>64}");
        let bytes = hex::decode(padded).map_err(|_| ObjectIdError::Hex)?;
        Self::from_bytes(bytes)
    }
}

impl fmt::Display for ObjectID {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "0x{}", hex::encode(self.0))
    }
}

impl fmt::Debug for ObjectID {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

impl AsRef<[u8]> for ObjectID {
    fn as_ref(&self) -> &[u8] {
        &self.0
    }
}

/// Lets `&ObjectID` coerce to `&[u8; 32]`, as Sui's `ObjectID` does in the
/// upstream tests.
impl std::ops::Deref for ObjectID {
    type Target = [u8; 32];

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl From<[u8; 32]> for ObjectID {
    fn from(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }
}

impl Serialize for ObjectID {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        if serializer.is_human_readable() {
            serializer.serialize_str(&self.to_string())
        } else {
            self.0.serialize(serializer)
        }
    }
}

impl<'de> Deserialize<'de> for ObjectID {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        if deserializer.is_human_readable() {
            let s = String::deserialize(deserializer)?;
            s.parse().map_err(D::Error::custom)
        } else {
            Ok(Self(<[u8; 32]>::deserialize(deserializer)?))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bcs_is_bare_32_bytes() {
        let id = ObjectID::new([7; 32]);
        let bytes = bcs::to_bytes(&id).unwrap();
        assert_eq!(bytes, vec![7; 32]);
        assert_eq!(bcs::from_bytes::<ObjectID>(&bytes).unwrap(), id);
    }

    #[test]
    fn json_is_prefixed_hex() {
        let id = ObjectID::from_str("0x2").unwrap();
        let json = serde_json::to_string(&id).unwrap();
        assert_eq!(
            json,
            "\"0x0000000000000000000000000000000000000000000000000000000000000002\""
        );
        assert_eq!(serde_json::from_str::<ObjectID>(&json).unwrap(), id);
    }
}
