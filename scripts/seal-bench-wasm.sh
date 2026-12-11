#!/usr/bin/env bash
# Builds the Rust sealed-key code (crates/buzz-sealed, through scripts/seal-wasm) to WebAssembly and makes the browser
# glue for it, for scripts/seal-bench-run.mjs.
#
# Needs: the wasm32 Rust target (`rustup target add wasm32-unknown-unknown`), clang with the wasm32 backend (the
# curve library's C code is built with it), and the `wasm-bindgen` command of the same version as the crate
# (0.2.130: `cargo install wasm-bindgen-cli --version 0.2.130 --locked`; set WASM_BINDGEN to its path if it is not on PATH).
#
# Usage: scripts/seal-bench-wasm.sh [outDir]      (default: scripts/seal-wasm/out)
#        CARGO_TARGET_DIR=... to keep the build away from the repository.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$PATH"
out="${1:-scripts/seal-wasm/out}"
target="${CARGO_TARGET_DIR:-scripts/seal-wasm/target}"
bindgen="${WASM_BINDGEN:-wasm-bindgen}"

CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}" CARGO_TARGET_DIR="$target" \
  cargo build --release --target wasm32-unknown-unknown --manifest-path scripts/seal-wasm/Cargo.toml
mkdir -p "$out"
"$bindgen" --target web --out-dir "$out" "$target/wasm32-unknown-unknown/release/seal_wasm_bench.wasm"
ls -l "$out"
