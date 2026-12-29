#!/usr/bin/env bash
# Rebuild the Villager pack from scratch: the Node 24 glTF generator + its
# self-check for all three palette variants (Wren, Moss the gardener, Pip the
# merchant), Wren's Baku preview (hero Idle + four clip stills + 2x2 clip
# contact sheet), one Baku hero preview each for Moss and Pip, then validation
# + manifest.
#
#   bash scripts/world-assets/villager/run.sh
#
# Environment:
#   BAKU_RUNTIME_DIR          Baku state/cache root   (default: /tmp/creaton-baku-runtime)
#   BAKU_VILLAGER_BUILD_DIR   JSON reports from Baku  (default: /tmp/creaton-villager-build)
#   BAKU_SESSION_PREFIX       session-name prefix    (default: creaton-villager)
#   GLTF_VALIDATOR_MODULE     optional path to the npm gltf-validator module
#                             (validate.mjs also checks /tmp/gltf-validator/node_modules/gltf-validator)
#
# Nothing here writes outside scripts/world-assets/villager/**,
# gameweb/public/world-assets/villager/** and the two /tmp directories above.
# The Baku install itself (~/.local/share/baku) and the Blender runtime are
# never committed. Only this script's own sessions are reset/closed.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
VILLAGER_DIR="$REPO_ROOT/scripts/world-assets/villager"
PUBLIC_DIR="$REPO_ROOT/gameweb/public/world-assets/villager"
PREVIEW_DIR="$PUBLIC_DIR/previews"
BUILD_DIR="${BAKU_VILLAGER_BUILD_DIR:-/tmp/creaton-villager-build}"
PREFIX="${BAKU_SESSION_PREFIX:-creaton-villager}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/creaton-baku-runtime}"
export PATH="$HOME/.local/bin:$PATH"

S_PREVIEW="$PREFIX-preview"
S_SHEET="$PREFIX-sheet"
S_GARDENER="$PREFIX-gardener"
S_MERCHANT="$PREFIX-merchant"

if ! command -v ba >/dev/null 2>&1; then
  cat >&2 <<'EOF'
Baku (ba) is not on PATH.

Install it once with:
  curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh
  export PATH="$HOME/.local/bin:$PATH"
EOF
  exit 1
fi

# Node 24 comes from the repo's Hermit environment when present.
if [ -f "$REPO_ROOT/bin/activate-hermit" ]; then
  set +u
  # shellcheck disable=SC1091
  . "$REPO_ROOT/bin/activate-hermit"
  set -u
fi
if ! command -v node >/dev/null 2>&1; then
  echo "node was not found; Node 24 is needed for villager.mjs/validate.mjs (try: . ./bin/activate-hermit)" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "node $NODE_MAJOR found; Node 24+ is needed (try: . ./bin/activate-hermit)" >&2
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
  for s in "$S_PREVIEW" "$S_SHEET" "$S_GARDENER" "$S_MERCHANT"; do
    ba --session "$s" session.shutdown >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# 1. Generate the three GLBs (deterministic; Node built-ins + local assets.mjs)
#    and self-validate each one. Wren is the default variant and keeps the
#    original file name/bytes; Moss and Pip are palette-only variants.
for variant in wren gardener merchant; do
  echo "[glb] generating + self-checking $variant ..."
  node "$VILLAGER_DIR/villager.mjs" --variant "$variant"
done

# 2. Import the GLB in Baku and render the hero Idle preview + four clip stills.
echo "[preview] reset session '$S_PREVIEW' and run villager-preview.js ..."
# Warm-up shader compilation on a brand-new runtime can take a few minutes for
# the first EEVEE render; cached renders take a few seconds.
ba --session "$S_PREVIEW" session.reset --width 1024 --height 768 --samples 32 >/dev/null
# --module_paths lets villager-preview.js import the shared, unmodified spike
# helpers (../spike/lib/geo.js and ../spike/lib/stage.js); Baku refuses imports
# that leave the script's own directory unless their root is listed here.
if ! ba --session "$S_PREVIEW" script "$VILLAGER_DIR/villager-preview.js" --root "$REPO_ROOT" \
    --module_paths "$REPO_ROOT/scripts/world-assets" --timeout_ms 900000 \
    --params "{\"outDir\":\"$PUBLIC_DIR\",\"previewDir\":\"$PREVIEW_DIR\"}" \
    >"$BUILD_DIR/preview.json" 2>"$BUILD_DIR/preview.err"; then
  echo "!! preview failed; tail of $BUILD_DIR/preview.err:" >&2
  tail -c 2500 "$BUILD_DIR/preview.err" >&2 || true
  exit 1
fi
echo "[preview] ok"

# 3. Tile the four clip stills into a labelled 2x2 sheet (no GPU needed).
echo "[sheet] composing previews/villager-clips.png ..."
if ! ba --session "$S_SHEET" render.contact_sheet \
    --path "$PREVIEW_DIR/villager-clips.png" \
    --images "[\"$PREVIEW_DIR/villager-walk.png\",\"$PREVIEW_DIR/villager-run.png\",\"$PREVIEW_DIR/villager-jump.png\",\"$PREVIEW_DIR/villager-use.png\"]" \
    --cols 2 --tile_width 512 --tile_height 512 --gutter 10 \
    --title "Wren the village guide — animation clips  |  Baku 0.7.5 / Blender 5.3 EEVEE" \
    --labels '["Walk 1.0 s loop","Run 0.7 s loop","Jump 0.5 s one-shot","Use 0.6 s one-shot"]' \
    --detail true >"$BUILD_DIR/sheet.json" 2>"$BUILD_DIR/sheet.err"; then
  echo "!! contact sheet failed; tail of $BUILD_DIR/sheet.err:" >&2
  tail -c 2000 "$BUILD_DIR/sheet.err" >&2 || true
  exit 1
fi
echo "[sheet] ok"

# Baku writes a cells.json sidecar next to every contact sheet; keep previews clean.
rm -f "$PREVIEW_DIR"/*.cells.json

# 3b. Hero previews for the two palette variants (Moss and Pip). Each uses its
#     own Baku session and renders only the Idle hero still at 1024x768.
render_hero() {
  local variant="$1" glb="$2" hero="$3" asset_id="$4" display_name="$5" session="$6" report="$7"
  echo "[preview] reset session '$session' and render previews/$hero ..."
  ba --session "$session" session.reset --width 1024 --height 768 --samples 32 >/dev/null
  local params
  params="{\"outDir\":\"$PUBLIC_DIR\",\"previewDir\":\"$PREVIEW_DIR\",\"glb\":\"$PUBLIC_DIR/$glb\",\"heroFile\":\"$hero\",\"heroOnly\":true,\"variant\":\"$variant\",\"assetId\":\"$asset_id\",\"displayName\":\"$display_name\"}"
  if ! ba --session "$session" script "$VILLAGER_DIR/villager-preview.js" --root "$REPO_ROOT" \
      --module_paths "$REPO_ROOT/scripts/world-assets" --timeout_ms 900000 \
      --params "$params" >"$BUILD_DIR/$report" 2>"$BUILD_DIR/${report%.json}.err"; then
    echo "!! $variant preview failed; tail of $BUILD_DIR/${report%.json}.err:" >&2
    tail -c 2500 "$BUILD_DIR/${report%.json}.err" >&2 || true
    exit 1
  fi
  ba --session "$session" session.shutdown >/dev/null 2>&1 || true
  echo "[preview] ok ($variant)"
}

render_hero gardener villager-gardener.glb gardener.png gardener Moss "$S_GARDENER" gardener.json
render_hero merchant villager-merchant.glb merchant.png merchant Pip "$S_MERCHANT" merchant.json

# 4. Validate + write the manifest (also runs the Khronos validator when available).
echo ""
node "$VILLAGER_DIR/validate.mjs" --build-dir "$BUILD_DIR"

# 5. Make the public outputs world-readable so a local web server or another
# user can serve them. (Baku writes its PNGs with owner-only permissions.)
chmod 755 "$PUBLIC_DIR" "$PREVIEW_DIR" 2>/dev/null || true
chmod 644 "$PUBLIC_DIR"/*.glb "$PUBLIC_DIR"/manifest.json "$PREVIEW_DIR"/*.png 2>/dev/null || true
