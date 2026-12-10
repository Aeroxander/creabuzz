# What is vendored here, and from where

Unaudited, test networks only. Every file in this folder is a copy, byte for byte, and `../SOURCES.sha256` holds its
SHA-256; `scripts/pq-pins-check.mjs` fails when a byte differs.

| Folder or file | Repository | Commit | Licence |
| --- | --- | --- | --- |
| `src/ZKNOX_*.sol` (eleven files: the ML-DSA-65 verifier and what it imports) | <https://github.com/ZKNoxHQ/ETHDILITHIUM> | `ec2f7e61c1f130da920994ff344a7d5c14a79469` | MIT, "Copyright (c) 2025 ZKNoxHQ" (`LICENSE`) |
| `test/f1600_170.hex` (the Keccak-f[1600] helper's runtime, 21,622 bytes as hex) | <https://github.com/ZKNoxHQ/ETHDILITHIUM> | `ec2f7e61c1f130da920994ff344a7d5c14a79469` | the same |
| `script/DeployF1600Helper.s.sol` (kept for reference: it shows how the helper is deployed; it is not built) | <https://github.com/ZKNoxHQ/ETHDILITHIUM> | `ec2f7e61c1f130da920994ff344a7d5c14a79469` | the same |
| `InterfaceVerifier/IVerifier.sol` | <https://github.com/ZKNoxHQ/InterfaceVerifier> (the folder there is `src/`; here it sits where GRIFT's build had it) | `5ec0596c7fad2fcdde8bdb2dd50565858c84007c` (the commit ETHDILITHIUM's submodule names) | MIT (`InterfaceVerifier/LICENSE`) |

The verifier is the contract `ZKNOX_dilithium65` of ETHDILITHIUM, used unchanged, as GRIFT used it. The paths are those of
GRIFT's build (`vendor/ethdilithium/src/`, `vendor/ethdilithium/InterfaceVerifier/`): the metadata hash at the end of each
contract names its sources by path, so another layout would build another code hash.
