#!/usr/bin/env bash
# Rebuild the World Assets spike from scratch: 3 Baku asset generators, the
# Node sprout generator, a Baku preview of the sprout GLB, the Baku contact
# sheet, then validation + manifest.
#
#   bash scripts/world-assets/spike/run.sh
#
# Environment:
#   BAKU_RUNTIME_DIR         Baku state/cache root   (default: /tmp/creaton-baku-runtime)
#   BAKU_SPIKE_BUILD_DIR     JSON reports from Baku  (default: /tmp/creaton-world-assets-build)
#   BAKU_SESSION_PREFIX      session-name prefix    (default: creaton-spike)
#
# Nothing here writes outside scripts/world-assets/**, gameweb/public/world-assets/**
# and the two /tmp directories above. The Baku install itself (~/.local/share/baku)
# and the Blender runtime are never committed.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SPIKE_DIR="$REPO_ROOT/scripts/world-assets/spike"
PUBLIC_DIR="$REPO_ROOT/gameweb/public/world-assets/spike"
PREVIEW_DIR="$PUBLIC_DIR/previews"
BUILD_DIR="${BAKU_SPIKE_BUILD_DIR:-/tmp/creaton-world-assets-build}"
PREFIX="${BAKU_SESSION_PREFIX:-creaton-spike}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/creaton-baku-runtime}"
export PATH="$HOME/.local/bin:$PATH"

S_TREE="$PREFIX-tree"
S_CROP="$PREFIX-crop"
S_CAFE="$PREFIX-cafe"
S_SPROUT="$PREFIX-sprout"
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

mkdir -p "$PUBLIC_DIR" "$PREVIEW_DIR" "$BUILD_DIR"
echo "Baku:        $(ba --version)"
echo "runtime dir: $BAKU_RUNTIME_DIR"
echo "build dir:   $BUILD_DIR"
echo "outputs:     $PUBLIC_DIR"
echo ""

cleanup() {
  # Close only the sessions this script owns; ignore "already closed".
  for s in "$S_TREE" "$S_CROP" "$S_CAFE" "$S_SPROUT" "$S_SHEET"; do
    ba --session "$s" session.shutdown >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# run_asset <name> <script> <session> <build-dir report name>
run_asset() {
  local name="$1" script="$2" session="$3" report="$4"
  echo "[$name] reset session '$session' and run $script ..."
  # Warm-up shader compilation on a brand-new runtime can take a few minutes
  # for the first EEVEE render; cached renders take a few seconds.
  ba --session "$session" session.reset --width 1024 --height 768 --samples 32 >/dev/null
  if ! ba --session "$session" script "$SPIKE_DIR/$script" --root "$REPO_ROOT" --timeout_ms 900000 \
      --params "{\"outDir\":\"$PUBLIC_DIR\",\"previewDir\":\"$PREVIEW_DIR\"}" \
      >"$BUILD_DIR/$report" 2>"$BUILD_DIR/${report%.json}.err"; then
    echo "!! $name generation failed; tail of $BUILD_DIR/${report%.json}.err:" >&2
    tail -c 2500 "$BUILD_DIR/${report%.json}.err" >&2 || true
    exit 1
  fi
  echo "[$name] ok"
}

run_asset tree tree.js "$S_TREE" tree.json
run_asset crop crop-turnip.js "$S_CROP" crop.json
run_asset cafe cafe-set.js "$S_CAFE" cafe.json

# 4. sprout avatar: Node generator (glTF bytes, no Baku export) + Baku preview.
echo "[sprout] generating sprout.glb ..."
node "$SPIKE_DIR/sprout.mjs"
run_asset sprout sprout-preview.js "$S_SPROUT" sprout.json

# Main contact sheet: tile the three hero previews, no GPU needed.
echo "[sheet] composing previews/contact-sheet.png ..."
if ! ba --session "$S_SHEET" render.contact_sheet \
    --path "$PREVIEW_DIR/contact-sheet.png" \
    --images "[\"$PREVIEW_DIR/tree.png\",\"$PREVIEW_DIR/crop-turnip-stages.png\",\"$PREVIEW_DIR/cafe-set.png\"]" \
    --cols 3 --tile_width 800 --tile_height 600 --gutter 10 \
    --title "Creaton world asset spike  |  Baku 0.7.5 / Blender 5.3 EEVEE  |  tree, turnip growth stages, cafe set" \
    --labels '["tree.glb","crop-turnip-stage-1..5.glb","cafe-set.glb"]' \
    --detail true >"$BUILD_DIR/sheet.json" 2>"$BUILD_DIR/sheet.err"; then
  echo "!! contact sheet failed; tail of $BUILD_DIR/sheet.err:" >&2
  tail -c 2000 "$BUILD_DIR/sheet.err" >&2 || true
  exit 1
fi
echo "[sheet] ok"

# Baku writes a cells.json sidecar next to every contact sheet; keep previews clean.
rm -f "$PREVIEW_DIR"/*.cells.json

echo ""
node "$SPIKE_DIR/validate.mjs" --build-dir "$BUILD_DIR"

# Baku writes GLBs with owner-only permissions; make the public outputs
# world-readable so a local web server or another user can serve them.
chmod 644 "$PUBLIC_DIR"/*.glb "$PUBLIC_DIR"/manifest.json "$PREVIEW_DIR"/*.png 2>/dev/null || true
