#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)/src/main/resources/META-INF/resources/assets/vendor/elv-sim-wasm"

cd "$SCRIPT_DIR"
cargo test
cargo build --target wasm32-unknown-unknown --release

mkdir -p "$OUT_DIR"
cp "$SCRIPT_DIR/target/wasm32-unknown-unknown/release/elv_sim_core.wasm" "$OUT_DIR/elv_sim_core.wasm"
ls -lh "$OUT_DIR/elv_sim_core.wasm"
