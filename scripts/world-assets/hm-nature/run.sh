#!/usr/bin/env bash
# Rebuild the HM nature pack from scratch:
#   1. pure-Node GLB + manifest generation (no Baku required)
#   2. optional Baku preview renders (pack.png, meadow.png)
#   3. dependency-free structural/budget/manifest validation
#   4. optional Khronos glTF-Validator pass if it is installed
#
#   bash scripts/world-assets/hm-nature/run.sh
#
# Environment:
#   HM_NATURE_BUILD_DIR        JSON reports/logs (default: /tmp/creaton-hm-nature-build)
#   BAKU_RUNTIME_DIR           Baku state/cache root (default: /tmp/creaton-baku-runtime)
#   HM_NATURE_SKIP_PREVIEW=1   skip the optional Baku preview render
#   HM_NATURE_SKIP_KHRONOS=1   skip the optional Khronos validator
#   GLTF_VALIDATOR             path to gltf-validator/index.js (optional)
#
# Only writes scripts/world-assets/hm-nature (never at runtime),
# gameweb/public/world-assets/hm/nature, gameweb/public/world-assets/hm/previews/nature
# and $HM_NATURE_BUILD_DIR. Uses one dedicated Baku session ("hm-nature-preview")
# and never resets any other session.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
GEN_DIR="$REPO_ROOT/scripts/world-assets/hm-nature"
OUT="$REPO_ROOT/gameweb/public/world-assets/hm/nature"
PREV="$REPO_ROOT/gameweb/public/world-assets/hm/previews/nature"
BUILD_DIR="${HM_NATURE_BUILD_DIR:-/tmp/creaton-hm-nature-build}"
SESSION="hm-nature-preview"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/creaton-baku-runtime}"
export PATH="$HOME/.local/bin:$PATH"
mkdir -p "$OUT" "$PREV" "$BUILD_DIR"

# Node (prefer the repo's Hermit toolchain when present).
if [ -f "$REPO_ROOT/bin/activate-hermit" ]; then
  set +u
  # shellcheck disable=SC1091
  . "$REPO_ROOT/bin/activate-hermit"
  set -u
fi
if ! command -v node >/dev/null 2>&1; then
  echo "node was not found; Node 18+ is needed for assets.mjs / validate.mjs" >&2
  exit 1
fi

cleanup() {
  # Close only the preview session this script owns; ignore "already closed".
  ba --session "$SESSION" session.shutdown >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "[1/4] generating GLBs + manifest (pure Node, no Baku) ..."
node "$GEN_DIR/assets.mjs" --out "$OUT" 2>&1 | tee "$BUILD_DIR/assets.log"
echo ""

if [ "${HM_NATURE_SKIP_PREVIEW:-0}" = "1" ]; then
  echo "[2/4] previews skipped (HM_NATURE_SKIP_PREVIEW=1)"
elif ! command -v ba >/dev/null 2>&1; then
  echo "[2/4] Baku (ba) not found; skipping optional previews. The generated GLBs/manifest are unaffected."
else
  echo "[2/4] rendering optional previews with Baku (session '$SESSION') ..."
  ba --session "$SESSION" session.reset --width 1280 --height 800 --samples 48 >"$BUILD_DIR/preview-reset.json"
  NATURE_PARAMS="{\"outDir\":\"$OUT\",\"previewDir\":\"$PREV\"}"
  if ! ba --session "$SESSION" script "$GEN_DIR/preview.js" --root "$REPO_ROOT" --timeout_ms 900000 \
      --params "$NATURE_PARAMS" >"$BUILD_DIR/preview.json" 2>"$BUILD_DIR/preview.err"; then
    echo "!! preview render failed; tail of $BUILD_DIR/preview.err:" >&2
    tail -c 2500 "$BUILD_DIR/preview.err" >&2 || true
    echo "   The GLBs and manifest were already generated; rerun with HM_NATURE_SKIP_PREVIEW=1 to skip previews." >&2
    exit 1
  fi
  echo "  wrote $PREV/pack.png and $PREV/meadow.png"
fi
echo ""

echo "[3/4] validating structure, geometry, budgets and manifest ..."
node "$GEN_DIR/validate.mjs" --dir "$OUT" --report "$BUILD_DIR/validate.json"
echo ""

echo "[4/4] optional Khronos glTF-Validator ..."
if [ "${HM_NATURE_SKIP_KHRONOS:-0}" = "1" ]; then
  echo "  skipped (HM_NATURE_SKIP_KHRONOS=1)"
elif [ -n "${GLTF_VALIDATOR:-}" ] || [ -f "/tmp/creaton-hm-nature-tools/node_modules/gltf-validator/index.js" ] \
    || [ -d "$REPO_ROOT/node_modules/gltf-validator" ] || [ -d "$REPO_ROOT/gameweb/node_modules/gltf-validator" ]; then
  node "$GEN_DIR/validate-khronos.mjs" --dir "$OUT" --report "$BUILD_DIR/khronos.json"
else
  echo "  gltf-validator not installed; skipped (optional — see README for the one-line install)."
fi

# Baku may write owner-only files; keep the public outputs world-readable.
chmod 644 "$OUT"/*.glb "$OUT"/manifest.json "$OUT"/LICENSE.txt "$OUT"/README.md "$PREV"/*.png 2>/dev/null || true

echo ""
echo "Done."
echo "  assets:   $OUT"
echo "  previews: $PREV"
echo "  reports:  $BUILD_DIR"
