#!/usr/bin/env bash
# Rebuild the Alderwick buildings pack from scratch: six Baku asset generators
# (one clean session per asset, through the shared HM building generator with
# params.style = "alderwick"), the 3x2 contact sheet, then validation + manifest.
#
#   bash scripts/world-assets/alderwick-kit/run.sh
#
# Environment:
#   BAKU_RUNTIME_DIR                 Baku state/cache root   (default: /tmp/creaton-baku-runtime)
#   BAKU_ALDERWICK_KIT_BUILD_DIR     JSON reports from Baku  (default: /tmp/creaton-alderwick-kit-build)
#   BAKU_SESSION_PREFIX              session-name prefix    (default: alderwick-kit)
#   ALDERWICK_GLTF_VALIDATOR_DIR     dir containing the npm gltf-validator package
#                                    (default: /tmp/alderwick-kit-tools/node_modules if present;
#                                     install: npm install --prefix /tmp/alderwick-kit-tools gltf-validator)
#
# Nothing here writes outside scripts/world-assets/alderwick-kit/**,
# scripts/world-assets/hm-buildings/lib/alderwick.mjs (read-only here),
# gameweb/public/world-assets/alderwick/**, the two /tmp directories above and
# the optional validator tool dir. Only this script's own Baku sessions are
# reset/closed. The HM pack (gameweb/public/world-assets/hm/**) is never touched.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
KIT_DIR="$REPO_ROOT/scripts/world-assets/alderwick-kit"
HM_DIR="$REPO_ROOT/scripts/world-assets/hm-buildings"
PUBLIC_DIR="$REPO_ROOT/gameweb/public/world-assets/alderwick/buildings"
PREVIEW_DIR="$REPO_ROOT/gameweb/public/world-assets/alderwick/previews/buildings"
BUILD_DIR="${BAKU_ALDERWICK_KIT_BUILD_DIR:-/tmp/creaton-alderwick-kit-build}"
STAGE_DIR="$BUILD_DIR/stage"
PREFIX="${BAKU_SESSION_PREFIX:-alderwick-kit}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/creaton-baku-runtime}"
export PATH="$HOME/.local/bin:$PATH"

# Phase 1: five primary variants + the optional meeting house (kept in this
# deliverable). The generator id "meeting-house" is available only with
# params.style = "alderwick".
ASSETS=(farmhouse barn shipping-bin windmill village-store meeting-house)
S_SHEET="$PREFIX-sheet"
declare -a SESSIONS=("$S_SHEET")
for a in "${ASSETS[@]}"; do SESSIONS+=("$PREFIX-$a"); done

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

# Stage every export/render in /tmp and copy only finished files into the
# public tree, so the client never sees Baku's transient .ba-export-* dirs.
rm -rf "${STAGE_DIR:?}"
mkdir -p "$PUBLIC_DIR" "$PREVIEW_DIR" "$BUILD_DIR" "$STAGE_DIR"
find "$PUBLIC_DIR" "$PREVIEW_DIR" -maxdepth 1 -name '.ba-export-*' -exec rm -rf {} + 2>/dev/null || true
echo "Baku:        $(ba --version)"
echo "Node:        $(node --version)"
echo "runtime dir: $BAKU_RUNTIME_DIR"
echo "build dir:   $BUILD_DIR"
echo "stage dir:   $STAGE_DIR"
echo "outputs:     $PUBLIC_DIR"
echo "previews:    $PREVIEW_DIR"
echo "style:       alderwick (params.style=alderwick)"
echo ""

cleanup() {
  # Close only the sessions this script owns; ignore "already closed".
  for s in "${SESSIONS[@]}"; do
    ba --session "$s" session.shutdown >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# run_asset <asset-id> <session>
run_asset() {
  local asset="$1" session="$2"
  echo "[$asset] reset session '$session' and run buildings.js (style=alderwick, asset=$asset) ..."
  # Cold-runtime EEVEE shader compilation can take a few minutes for the first
  # render; cached renders take a few seconds.
  ba --session "$session" session.reset --width 1024 --height 768 --samples 32 >/dev/null
  if ! ba --session "$session" script "$HM_DIR/buildings.js" --root "$STAGE_DIR" --timeout_ms 900000 \
      --params "{\"style\":\"alderwick\",\"outDir\":\"$STAGE_DIR\",\"previewDir\":\"$STAGE_DIR\",\"asset\":\"$asset\"}" \
      >"$BUILD_DIR/$asset.json" 2>"$BUILD_DIR/$asset.err"; then
    echo "!! $asset generation failed; tail of $BUILD_DIR/$asset.err:" >&2
    tail -c 2500 "$BUILD_DIR/$asset.err" >&2 || true
    tail -c 6000 "$BUILD_DIR/$asset.json" >&2 || true
    exit 1
  fi
  # Copy only finished artefacts into the public tree (atomic install per file).
  install -m 644 "$STAGE_DIR/$asset.glb" "$PUBLIC_DIR/$asset.glb"
  install -m 644 "$STAGE_DIR/$asset.png" "$PREVIEW_DIR/$asset.png"
  # This asset's work is done: free its Blender session before the next reset.
  ba --session "$session" session.shutdown >/dev/null 2>&1 || true
  echo "[$asset] ok"
}

for a in "${ASSETS[@]}"; do
  run_asset "$a" "$PREFIX-$a"
done

# Main contact sheet: tile the six previews, no GPU needed.
echo "[sheet] composing previews/buildings/contact-sheet.png ..."
IMAGES_JSON="["
LABELS_JSON="["
for i in "${!ASSETS[@]}"; do
  a="${ASSETS[$i]}"
  if [ "$i" -gt 0 ]; then IMAGES_JSON+=","; LABELS_JSON+=","; fi
  IMAGES_JSON+="\"$PREVIEW_DIR/$a.png\""
  LABELS_JSON+="\"$a.glb\""
done
IMAGES_JSON+="]"
LABELS_JSON+="]"
if ! ba --session "$S_SHEET" render.contact_sheet \
    --path "$BUILD_DIR/contact-sheet.png" \
    --images "$IMAGES_JSON" \
    --cols 3 --tile_width 800 --tile_height 600 --gutter 12 \
    --title "Creaton Alderwick buildings  |  Baku 0.7.5 / Blender 5.3 EEVEE  |  farmhouse, barn, shipping bin, windmill, village store, meeting house" \
    --labels "$LABELS_JSON" \
    --detail true >"$BUILD_DIR/sheet.json" 2>"$BUILD_DIR/sheet.err"; then
  echo "!! contact sheet failed; tail of $BUILD_DIR/sheet.err:" >&2
  tail -c 2500 "$BUILD_DIR/sheet.err" >&2 || true
  exit 1
fi
install -m 644 "$BUILD_DIR/contact-sheet.png" "$PREVIEW_DIR/contact-sheet.png"
echo "[sheet] ok"
rm -f "$PREVIEW_DIR"/*.cells.json "$BUILD_DIR"/*.cells.json

echo ""
# Optional Khronos glTF-Validator (not a repo dependency; installed in /tmp).
VALIDATOR_ARGS=(--build-dir "$BUILD_DIR")
if [ -n "${ALDERWICK_GLTF_VALIDATOR_DIR:-}" ]; then
  VALIDATOR_ARGS+=(--gltf-validator-dir "$ALDERWICK_GLTF_VALIDATOR_DIR")
elif [ -f "/tmp/alderwick-kit-tools/node_modules/gltf-validator/package.json" ]; then
  VALIDATOR_ARGS+=(--gltf-validator-dir "/tmp/alderwick-kit-tools/node_modules")
fi
node "$KIT_DIR/validate.mjs" "${VALIDATOR_ARGS[@]}"

# Baku writes GLBs with owner-only permissions; make the public outputs
# world-readable so a local web server or another user can serve them.
chmod 755 "$PUBLIC_DIR" "$PREVIEW_DIR" 2>/dev/null || true
chmod 644 "$PUBLIC_DIR"/*.glb "$PUBLIC_DIR"/manifest.json "$PREVIEW_DIR"/*.png 2>/dev/null || true
