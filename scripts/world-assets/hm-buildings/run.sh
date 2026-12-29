#!/usr/bin/env bash
# Rebuild the HM buildings pack from scratch: six Baku asset generators
# (one clean session per asset, via buildings.js --params asset=...), the
# 3x2 contact sheet, then validation + manifest.
#
#   bash scripts/world-assets/hm-buildings/run.sh
#
# Environment:
#   BAKU_RUNTIME_DIR            Baku state/cache root   (default: /tmp/creaton-baku-runtime)
#   BAKU_HM_BUILDINGS_BUILD_DIR JSON reports from Baku  (default: /tmp/creaton-hm-buildings-build)
#   BAKU_SESSION_PREFIX         session-name prefix    (default: hm-buildings)
#
# Nothing here writes outside scripts/world-assets/hm-buildings/**,
# gameweb/public/world-assets/hm/buildings/**, the two /tmp directories above
# and the previews/buildings PNGs. Only this script's own Baku sessions are
# reset/closed; other agents' Baku sessions and the shared runtime dir are
# left alone. The Baku install itself (~/.local/share/baku) and the Blender
# runtime are never committed.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
HM_DIR="$REPO_ROOT/scripts/world-assets/hm-buildings"
PUBLIC_DIR="$REPO_ROOT/gameweb/public/world-assets/hm/buildings"
PREVIEW_DIR="$REPO_ROOT/gameweb/public/world-assets/hm/previews/buildings"
BUILD_DIR="${BAKU_HM_BUILDINGS_BUILD_DIR:-/tmp/creaton-hm-buildings-build}"
STAGE_DIR="$BUILD_DIR/stage"
PREFIX="${BAKU_SESSION_PREFIX:-hm-buildings}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/creaton-baku-runtime}"
export PATH="$HOME/.local/bin:$PATH"

S_FARMHOUSE="$PREFIX-farmhouse"
S_BARN="$PREFIX-barn"
S_COOP="$PREFIX-chicken-coop"
S_BIN="$PREFIX-shipping-bin"
S_WINDMILL="$PREFIX-windmill"
S_STORE="$PREFIX-village-store"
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
  echo "node was not found; Node 20+ is needed for validate.mjs (try: . ./bin/activate-hermit)" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "node $NODE_MAJOR found; Node 20+ is needed for validate.mjs (try: . ./bin/activate-hermit)" >&2
  exit 1
fi

# Baku's export.glb creates a transient .ba-export-<asset>-* work directory
# beside its target while writing. Stage every export/render in /tmp and copy
# only finished files into the public tree, so the client never sees temp dirs
# inside gameweb/public/world-assets/hm/buildings.
rm -rf "${STAGE_DIR:?}"
mkdir -p "$PUBLIC_DIR" "$PREVIEW_DIR" "$BUILD_DIR" "$STAGE_DIR"
# Defensive: clear any transient Baku export dirs left in our own public dirs
# by an interrupted earlier run.
find "$PUBLIC_DIR" "$PREVIEW_DIR" -maxdepth 1 -name '.ba-export-*' -exec rm -rf {} + 2>/dev/null || true
echo "Baku:        $(ba --version)"
echo "Node:        $(node --version)"
echo "runtime dir: $BAKU_RUNTIME_DIR"
echo "build dir:   $BUILD_DIR"
echo "stage dir:   $STAGE_DIR"
echo "outputs:     $PUBLIC_DIR"
echo "previews:    $PREVIEW_DIR"
echo ""

cleanup() {
  # Close only the sessions this script owns; ignore "already closed".
  for s in "$S_FARMHOUSE" "$S_BARN" "$S_COOP" "$S_BIN" "$S_WINDMILL" "$S_STORE" "$S_SHEET"; do
    ba --session "$s" session.shutdown >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# run_asset <asset-id> <session> <build-dir report name>
run_asset() {
  local asset="$1" session="$2" report="$3"
  echo "[$asset] reset session '$session' and run buildings.js (asset=$asset) ..."
  # Warm-up shader compilation on a brand-new runtime can take a few minutes
  # for the first EEVEE render; cached renders take a few seconds.
  ba --session "$session" session.reset --width 1024 --height 768 --samples 32 >/dev/null
  # Baku only allows writes under --root, so root the script at the /tmp stage
  # dir (the generator and its helpers are read-only imports from the repo).
  if ! ba --session "$session" script "$HM_DIR/buildings.js" --root "$STAGE_DIR" --timeout_ms 900000 \
      --params "{\"outDir\":\"$STAGE_DIR\",\"previewDir\":\"$STAGE_DIR\",\"asset\":\"$asset\"}" \
      >"$BUILD_DIR/$report.json" 2>"$BUILD_DIR/$report.err"; then
    echo "!! $asset generation failed; tail of $BUILD_DIR/$report.err:" >&2
    tail -c 2500 "$BUILD_DIR/$report.err" >&2 || true
    tail -c 4000 "$BUILD_DIR/$report.json" >&2 || true
    exit 1
  fi
  # Copy only the finished artefacts into the public tree (atomic install).
  install -m 644 "$STAGE_DIR/$asset.glb" "$PUBLIC_DIR/$asset.glb"
  install -m 644 "$STAGE_DIR/$asset.png" "$PREVIEW_DIR/$asset.png"
  echo "[$asset] ok"
}

run_asset farmhouse "$S_FARMHOUSE" farmhouse
run_asset barn "$S_BARN" barn
run_asset chicken-coop "$S_COOP" chicken-coop
run_asset shipping-bin "$S_BIN" shipping-bin
run_asset windmill "$S_WINDMILL" windmill
run_asset village-store "$S_STORE" village-store

# Main contact sheet: tile the six previews, no GPU needed.
echo "[sheet] composing previews/buildings/contact-sheet.png ..."
if ! ba --session "$S_SHEET" render.contact_sheet \
    --path "$BUILD_DIR/contact-sheet.png" \
    --images "[\"$PREVIEW_DIR/farmhouse.png\",\"$PREVIEW_DIR/barn.png\",\"$PREVIEW_DIR/chicken-coop.png\",\"$PREVIEW_DIR/shipping-bin.png\",\"$PREVIEW_DIR/windmill.png\",\"$PREVIEW_DIR/village-store.png\"]" \
    --cols 3 --tile_width 800 --tile_height 600 --gutter 12 \
    --title "Creaton HM buildings  |  Baku 0.7.5 / Blender 5.3 EEVEE  |  farmhouse, barn, chicken coop, shipping bin, windmill, village store" \
    --labels '["farmhouse.glb","barn.glb","chicken-coop.glb","shipping-bin.glb","windmill.glb","village-store.glb"]' \
    --detail true >"$BUILD_DIR/sheet.json" 2>"$BUILD_DIR/sheet.err"; then
  echo "!! contact sheet failed; tail of $BUILD_DIR/sheet.err:" >&2
  tail -c 2000 "$BUILD_DIR/sheet.err" >&2 || true
  exit 1
fi
install -m 644 "$BUILD_DIR/contact-sheet.png" "$PREVIEW_DIR/contact-sheet.png"
echo "[sheet] ok"

# Baku writes a cells.json sidecar next to every contact sheet; keep previews clean.
rm -f "$PREVIEW_DIR"/*.cells.json "$BUILD_DIR"/*.cells.json

echo ""
node "$HM_DIR/validate.mjs" --build-dir "$BUILD_DIR"

# Baku writes GLBs with owner-only permissions; make the public outputs
# world-readable so a local web server or another user can serve them.
chmod 755 "$PUBLIC_DIR" "$PREVIEW_DIR" 2>/dev/null || true
chmod 644 "$PUBLIC_DIR"/*.glb "$PUBLIC_DIR"/manifest.json "$PREVIEW_DIR"/*.png 2>/dev/null || true
