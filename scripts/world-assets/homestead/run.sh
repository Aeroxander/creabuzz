#!/usr/bin/env bash
# Rebuild the Homestead Props pack from scratch: four Baku asset generators
# (one clean session per asset, via props.js --params asset=...), the 2x2
# contact sheet, then validation + manifest.
#
#   bash scripts/world-assets/homestead/run.sh
#
# Environment:
#   BAKU_RUNTIME_DIR           Baku state/cache root   (default: /tmp/creaton-baku-runtime)
#   BAKU_HOMESTEAD_BUILD_DIR   JSON reports from Baku  (default: /tmp/creaton-homestead-build)
#   BAKU_SESSION_PREFIX        session-name prefix    (default: creaton-homestead)
#
# Nothing here writes outside scripts/world-assets/homestead/**,
# gameweb/public/world-assets/homestead/** and the two /tmp directories above.
# The Baku install itself (~/.local/share/baku) and the Blender runtime are
# never committed. Only this script's own sessions are closed on exit.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
HOMESTEAD_DIR="$REPO_ROOT/scripts/world-assets/homestead"
PUBLIC_DIR="$REPO_ROOT/gameweb/public/world-assets/homestead"
PREVIEW_DIR="$PUBLIC_DIR/previews"
BUILD_DIR="${BAKU_HOMESTEAD_BUILD_DIR:-/tmp/creaton-homestead-build}"
PREFIX="${BAKU_SESSION_PREFIX:-creaton-homestead}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/creaton-baku-runtime}"
export PATH="$HOME/.local/bin:$PATH"

S_WELL="$PREFIX-well"
S_BENCH="$PREFIX-bench"
S_LANTERN="$PREFIX-lantern"
S_FENCE="$PREFIX-fence"
S_SHEET="$PREFIX-sheet"

if ! command -v ba >/dev/null 2>&1; then
  cat >&2 <<'EOF'
Baku (ba) is not on PATH.

Install it once with:
  curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh
  export PATH="$HOME/.local/bin:$PATH"
EOF
  exit 1
fi

# Node 24 (for validate.mjs) comes from the repo's Hermit environment when present.
if [ -f "$REPO_ROOT/bin/activate-hermit" ]; then
  set +u
  # shellcheck disable=SC1091
  . "$REPO_ROOT/bin/activate-hermit"
  set -u
fi
if ! command -v node >/dev/null 2>&1; then
  echo "node was not found; Node 24 is needed for validate.mjs (try: . ./bin/activate-hermit)" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "node $NODE_MAJOR found; Node 24+ is needed for validate.mjs (try: . ./bin/activate-hermit)" >&2
  exit 1
fi

mkdir -p "$PUBLIC_DIR" "$PREVIEW_DIR" "$BUILD_DIR"
echo "Baku:        $(ba --version)"
echo "Node:        $(node --version)"
echo "runtime dir: $BAKU_RUNTIME_DIR"
echo "build dir:   $BUILD_DIR"
echo "outputs:     $PUBLIC_DIR"
echo ""

cleanup() {
  # Close only the sessions this script owns; ignore "already closed".
  for s in "$S_WELL" "$S_BENCH" "$S_LANTERN" "$S_FENCE" "$S_SHEET"; do
    ba --session "$s" session.shutdown >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# run_asset <asset> <session> <build-dir report name>
run_asset() {
  local asset="$1" session="$2" report="$3"
  echo "[$asset] reset session '$session' and run props.js (asset=$asset) ..."
  # Warm-up shader compilation on a brand-new runtime can take a few minutes
  # for the first EEVEE render; cached renders take a few seconds.
  ba --session "$session" session.reset --width 1024 --height 768 --samples 32 >/dev/null
  # --module_paths lets props.js import the shared, unmodified spike helpers
  # (../spike/lib/geo.js and ../spike/lib/stage.js); Baku refuses imports that
  # leave the script's own directory unless their root is listed here.
  if ! ba --session "$session" script "$HOMESTEAD_DIR/props.js" --root "$REPO_ROOT" \
      --module_paths "$REPO_ROOT/scripts/world-assets" --timeout_ms 900000 \
      --params "{\"outDir\":\"$PUBLIC_DIR\",\"previewDir\":\"$PREVIEW_DIR\",\"asset\":\"$asset\"}" \
      >"$BUILD_DIR/$report" 2>"$BUILD_DIR/${report%.json}.err"; then
    echo "!! $asset generation failed; tail of $BUILD_DIR/${report%.json}.err:" >&2
    tail -c 2500 "$BUILD_DIR/${report%.json}.err" >&2 || true
    exit 1
  fi
  echo "[$asset] ok"
}

run_asset well "$S_WELL" well.json
run_asset bench "$S_BENCH" bench.json
run_asset lantern "$S_LANTERN" lantern.json
run_asset fence "$S_FENCE" fence.json

# Main contact sheet: tile the four previews, no GPU needed.
echo "[sheet] composing previews/contact-sheet.png ..."
if ! ba --session "$S_SHEET" render.contact_sheet \
    --path "$PREVIEW_DIR/contact-sheet.png" \
    --images "[\"$PREVIEW_DIR/well.png\",\"$PREVIEW_DIR/bench.png\",\"$PREVIEW_DIR/lantern.png\",\"$PREVIEW_DIR/fence.png\"]" \
    --cols 2 --tile_width 800 --tile_height 600 --gutter 12 \
    --title "Creaton homestead props  |  Baku 0.7.5 / Blender 5.3 EEVEE  |  well, bench, lantern, fence" \
    --labels '["well.glb","bench.glb","lantern.glb","fence.glb"]' \
    --detail true >"$BUILD_DIR/sheet.json" 2>"$BUILD_DIR/sheet.err"; then
  echo "!! contact sheet failed; tail of $BUILD_DIR/sheet.err:" >&2
  tail -c 2000 "$BUILD_DIR/sheet.err" >&2 || true
  exit 1
fi
echo "[sheet] ok"

# Baku writes a cells.json sidecar next to every contact sheet; keep previews clean.
rm -f "$PREVIEW_DIR"/*.cells.json

echo ""
node "$HOMESTEAD_DIR/validate.mjs" --build-dir "$BUILD_DIR"

# Baku writes GLBs with owner-only permissions; make the public outputs
# world-readable so a local web server or another user can serve them.
chmod 755 "$PUBLIC_DIR" "$PREVIEW_DIR" 2>/dev/null || true
chmod 644 "$PUBLIC_DIR"/*.glb "$PUBLIC_DIR"/manifest.json "$PREVIEW_DIR"/*.png 2>/dev/null || true
