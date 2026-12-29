#!/usr/bin/env bash
# Rebuild the original farm-animal pack from scratch:
#   1. Node generator + built-in self-check for all four GLBs
#      (dog.glb / hen.glb / cow.glb / sheep.glb)
#   2. Baku previews: a garden hero shot per animal and a clean studio
#      turnaround (front / three-quarter / side / back) tiled into a sheet
#   3. Independent validation (re-parsed GLBs, FK grounding, Khronos
#      glTF-Validator, byte-identical repeatability, preview checks) + manifest
#
#   bash scripts/world-assets/hm-animals/run.sh
#
# Environment:
#   BAKU_RUNTIME_DIR       Baku state/cache root  (default: /tmp/hm-animals-runtime)
#   BAKU_HM_BUILD_DIR      intermediate reports   (default: /tmp/hm-animals-build)
#   BAKU_SESSION_PREFIX    session-name prefix    (default: hm-animals)
#   GLTF_VALIDATOR_MODULE  optional path to the npm gltf-validator module
#                          (validate.mjs also checks /tmp/gltf-validator/node_modules/gltf-validator)
#
# Nothing here writes outside scripts/world-assets/hm-animals/**,
# gameweb/public/world-assets/hm/animals/**, gameweb/public/world-assets/hm/previews/animals/**
# and the two /tmp directories above. Only this script's own Baku sessions are
# reset/shut down. No other asset pack is touched. No reference-pack art is read.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SCRIPTS_DIR="$REPO_ROOT/scripts/world-assets/hm-animals"
PUBLIC_DIR="$REPO_ROOT/gameweb/public/world-assets/hm/animals"
PREVIEW_DIR="$REPO_ROOT/gameweb/public/world-assets/hm/previews/animals"
BUILD_DIR="${BAKU_HM_BUILD_DIR:-/tmp/hm-animals-build}"
STUDIO_DIR="$BUILD_DIR/studio"
PREFIX="${BAKU_SESSION_PREFIX:-hm-animals}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/hm-animals-runtime}"
export PATH="$HOME/.local/bin:$PATH"

S_HERO="$PREFIX-hero"
S_VIEWS="$PREFIX-views"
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

# Node 24 comes from the repo's Hermit environment when present.
if [ -f "$REPO_ROOT/bin/activate-hermit" ]; then
  set +u
  # shellcheck disable=SC1091
  . "$REPO_ROOT/bin/activate-hermit"
  set -u
fi
if ! command -v node >/dev/null 2>&1; then
  echo "node was not found; Node 24 is needed for hm-animals.mjs/validate.mjs (try: . ./bin/activate-hermit)" >&2
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$NODE_MAJOR" -lt 24 ]; then
  echo "node $NODE_MAJOR found; Node 24+ is needed (try: . ./bin/activate-hermit)" >&2
  exit 1
fi

mkdir -p "$PUBLIC_DIR" "$PREVIEW_DIR" "$BUILD_DIR" "$STUDIO_DIR"
echo "Baku:        $(ba --version)"
echo "Node:        $(node --version)"
echo "runtime dir: $BAKU_RUNTIME_DIR"
echo "build dir:   $BUILD_DIR"
echo "outputs:     $PUBLIC_DIR"
echo ""

cleanup() {
  for s in "$S_HERO" "$S_VIEWS" "$S_SHEET"; do
    ba --session "$s" session.shutdown >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# 1. Generate + self-validate all GLBs (deterministic, built-in modules only).
echo "[glb] generating + self-checking all four animals ..."
node "$SCRIPTS_DIR/hm-animals.mjs" --animal all

# 2. Baku previews.
render_previews() {
  local id="$1" rig="$2" body="$3" height="$4" idle="$5" name="$6" role="$7"

  echo "[hero] reset session '$S_HERO' and render previews/animals/$id.png ..."
  ba --session "$S_HERO" session.reset --width 1024 --height 768 --samples 32 >/dev/null
  local params="{\"glb\":\"$PUBLIC_DIR/$id.glb\",\"previewDir\":\"$PREVIEW_DIR\",\"animal\":\"$id\",\"name\":\"$name\",\"rig\":\"$rig\",\"body\":\"$body\",\"heroFile\":\"$id.png\",\"height\":$height,\"idleTime\":$idle}"
  if ! ba --session "$S_HERO" script "$SCRIPTS_DIR/preview.js" --root "$REPO_ROOT" \
      --module_paths "$REPO_ROOT/scripts/world-assets" --timeout_ms 900000 \
      --params "$params" >"$BUILD_DIR/$id-preview.json" 2>"$BUILD_DIR/$id-preview.err"; then
    echo "!! $id hero preview failed; tail of $BUILD_DIR/$id-preview.err:" >&2
    tail -c 2500 "$BUILD_DIR/$id-preview.err" >&2 || true
    exit 1
  fi

  echo "[views] reset session '$S_VIEWS' and render studio turnaround for $id ..."
  mkdir -p "$STUDIO_DIR/$id"
  ba --session "$S_VIEWS" session.reset --width 640 --height 800 --samples 32 >/dev/null
  local vparams="{\"glb\":\"$PUBLIC_DIR/$id.glb\",\"outDir\":\"$STUDIO_DIR/$id\",\"animal\":\"$id\",\"rig\":\"$rig\",\"body\":\"$body\",\"height\":$height}"
  if ! ba --session "$S_VIEWS" script "$SCRIPTS_DIR/views.js" --root "$REPO_ROOT" \
      --module_paths "$REPO_ROOT/scripts/world-assets" --timeout_ms 900000 \
      --params "$vparams" >"$BUILD_DIR/$id-views.json" 2>"$BUILD_DIR/$id-views.err"; then
    echo "!! $id studio views failed; tail of $BUILD_DIR/$id-views.err:" >&2
    tail -c 2500 "$BUILD_DIR/$id-views.err" >&2 || true
    exit 1
  fi

  echo "[sheet] composing previews/animals/$id-turnaround.png ..."
  if ! ba --session "$S_SHEET" render.contact_sheet \
      --path "$PREVIEW_DIR/$id-turnaround.png" \
      --images "[\"$STUDIO_DIR/$id/$id-front.png\",\"$STUDIO_DIR/$id/$id-threeq.png\",\"$STUDIO_DIR/$id/$id-side.png\",\"$STUDIO_DIR/$id/$id-back.png\"]" \
      --cols 4 --tile_width 480 --tile_height 600 --gutter 8 \
      --title "$name the $role — turnaround  |  Baku 0.7.5 / Blender 5.3 EEVEE" \
      --labels '["Front","Three-quarter","Side","Back"]' \
      --detail true >"$BUILD_DIR/$id-turnaround.json" 2>"$BUILD_DIR/$id-turnaround.err"; then
    echo "!! $id turnaround sheet failed; tail of $BUILD_DIR/$id-turnaround.err:" >&2
    tail -c 2000 "$BUILD_DIR/$id-turnaround.err" >&2 || true
    exit 1
  fi
  echo "[preview] ok ($id)"
}

render_previews dog DogRig DogBody 0.74 0.35 "Biscuit" "farm dog"
render_previews hen HenRig HenBody 0.48 0.85 "Nutmeg" "farm hen"
render_previews cow CowRig CowBody 1.33 1.2 "Clover" "farm cow"
render_previews sheep SheepRig SheepBody 0.93 0.6 "Poppy" "farm sheep"

# Baku writes a cells.json sidecar next to every contact sheet; keep previews clean.
rm -f "$PREVIEW_DIR"/*.cells.json

# 3. Independent validation + Khronos validator + repeatability + manifest.
echo ""
node "$SCRIPTS_DIR/validate.mjs"

# 4. Make the public outputs world-readable so a local web server or another
# user can serve them. (Baku writes its PNGs with owner-only permissions.)
chmod 755 "$PUBLIC_DIR" "$PREVIEW_DIR" 2>/dev/null || true
chmod 644 "$PUBLIC_DIR"/*.glb "$PUBLIC_DIR"/manifest.json "$PREVIEW_DIR"/*.png 2>/dev/null || true
