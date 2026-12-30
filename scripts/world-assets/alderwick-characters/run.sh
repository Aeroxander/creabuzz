#!/usr/bin/env bash
# Rebuild the Alderwick storybook recut of the original five procedural
# characters from scratch:
#   1. Node 24 generator + built-in self-check for all five recut GLBs
#      (farmer, wren, pip, bram, tilly) using the shared hm-characters builder
#      with the ALDERWICK profile (proportions, budgets, wave clearance,
#      exact Jump grounding, proportion bands).
#   2. Baku previews into gameweb/public/world-assets/alderwick/previews/characters/:
#      a garden hero for each character, four clip stills + a 2x2 clip sheet for
#      the farmer, and a clean studio turnaround sheet for every character.
#      These reuse the original HM Baku preview scripts (preview-only dressing;
#      nothing is exported into the GLBs).
#   3. Independent validation + recut proportion checks + HM default-profile
#      byte-identity guard + Khronos glTF-Validator + repeatability, then the
#      Alderwick manifest.
#
#   bash scripts/world-assets/alderwick-characters/run.sh
#
# Environment:
#   BAKU_RUNTIME_DIR             Baku state/cache root  (default: /tmp/alderwick-characters-runtime)
#   BAKU_ALDERWICK_BUILD_DIR     intermediate reports   (default: /tmp/alderwick-characters-build)
#   BAKU_SESSION_PREFIX          session-name prefix    (default: alderwick-characters)
#   GLTF_VALIDATOR_MODULE        optional path to the npm gltf-validator module
#                                (validate.mjs also checks /tmp/gltf-validator/node_modules/gltf-validator)
#
# Only writes under scripts/world-assets/alderwick-characters/**,
# gameweb/public/world-assets/alderwick/characters/**,
# gameweb/public/world-assets/alderwick/previews/characters/** and the two /tmp
# directories above. The HM pack outputs are only READ (for the byte-identity
# guard); they are never modified. Only this script's own Baku sessions are
# reset/shut down.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SCRIPTS_DIR="$REPO_ROOT/scripts/world-assets/alderwick-characters"
HM_SCRIPTS_DIR="$REPO_ROOT/scripts/world-assets/hm-characters"
PUBLIC_DIR="$REPO_ROOT/gameweb/public/world-assets/alderwick/characters"
PREVIEW_DIR="$REPO_ROOT/gameweb/public/world-assets/alderwick/previews/characters"
BUILD_DIR="${BAKU_ALDERWICK_BUILD_DIR:-/tmp/alderwick-characters-build}"
STUDIO_DIR="$BUILD_DIR/studio"
PREFIX="${BAKU_SESSION_PREFIX:-alderwick-characters}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/alderwick-characters-runtime}"
export PATH="$HOME/.local/bin:$PATH"

S_HERO="$PREFIX-hero"
S_VIEWS="$PREFIX-views"
S_SHEET="$PREFIX-sheet"

if ! command -v ba >/dev/null 2>&1; then
  cat >&2 <<'EOF'
Baku (ba) is not on PATH; it is needed for the optional previews.

Install it once with:
  curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh
  export PATH="$HOME/.local/bin:$PATH"

The GLBs themselves only need Node 24:
  node scripts/world-assets/alderwick-characters/alderwick-characters.mjs --character all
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
  echo "node was not found; Node 24 is needed by the generator/validator (try: . ./bin/activate-hermit)" >&2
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
  # Close only the sessions this script owns; ignore "already closed".
  for s in "$S_HERO" "$S_VIEWS" "$S_SHEET"; do
    ba --session "$s" session.shutdown >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

# 1. Generate + self-validate all recut GLBs (deterministic, built-in modules only).
echo "[glb] generating + self-checking all five Alderwick recut characters ..."
node "$SCRIPTS_DIR/alderwick-characters.mjs" --character all

# 2. Baku previews (one hero session reused with session.reset per character).
# The first EEVEE render on a brand-new runtime can take a few minutes to warm
# the shader cache; later renders are quick.
render_previews() {
  local id="$1" name="$2" role="$3" rig="$4" body="$5" hero="$6" clips="$7"

  echo "[hero] reset session '$S_HERO' and render previews/characters/$hero ..."
  ba --session "$S_HERO" session.reset --width 1024 --height 768 --samples 32 >/dev/null
  # Taller recut cast: pull the hero camera back so hats and boots keep a margin
  # (the shared default hero framing is tuned for the 1.26-1.33 m HM chibi).
  local params="{\"glb\":\"$PUBLIC_DIR/$id.glb\",\"previewDir\":\"$PREVIEW_DIR\",\"character\":\"$id\",\"rig\":\"$rig\",\"body\":\"$body\",\"heroFile\":\"$hero\",\"withClips\":$clips,\"heroView\":{\"location\":[1.28,-3.75,1.6],\"target\":[0,0,0.82],\"lens\":55}}"
  if ! ba --session "$S_HERO" script "$HM_SCRIPTS_DIR/preview.js" --root "$REPO_ROOT" \
      --module_paths "$REPO_ROOT/scripts/world-assets" --timeout_ms 900000 \
      --params "$params" >"$BUILD_DIR/$id-preview.json" 2>"$BUILD_DIR/$id-preview.err"; then
    echo "!! $id hero preview failed; tail of $BUILD_DIR/$id-preview.err:" >&2
    tail -c 2500 "$BUILD_DIR/$id-preview.err" >&2 || true
    exit 1
  fi

  echo "[views] reset session '$S_VIEWS' and render studio turnaround for $id ..."
  mkdir -p "$STUDIO_DIR/$id"
  ba --session "$S_VIEWS" session.reset --width 640 --height 800 --samples 32 >/dev/null
  local vparams="{\"glb\":\"$PUBLIC_DIR/$id.glb\",\"outDir\":\"$STUDIO_DIR/$id\",\"character\":\"$id\",\"rig\":\"$rig\",\"body\":\"$body\"}"
  if ! ba --session "$S_VIEWS" script "$HM_SCRIPTS_DIR/views.js" --root "$REPO_ROOT" \
      --module_paths "$REPO_ROOT/scripts/world-assets" --timeout_ms 900000 \
      --params "$vparams" >"$BUILD_DIR/$id-views.json" 2>"$BUILD_DIR/$id-views.err"; then
    echo "!! $id studio views failed; tail of $BUILD_DIR/$id-views.err:" >&2
    tail -c 2500 "$BUILD_DIR/$id-views.err" >&2 || true
    exit 1
  fi

  echo "[sheet] composing previews/characters/$id-turnaround.png ..."
  if ! ba --session "$S_SHEET" render.contact_sheet \
      --path "$PREVIEW_DIR/$id-turnaround.png" \
      --images "[\"$STUDIO_DIR/$id/$id-front.png\",\"$STUDIO_DIR/$id/$id-threeq.png\",\"$STUDIO_DIR/$id/$id-side.png\",\"$STUDIO_DIR/$id/$id-back.png\"]" \
      --cols 4 --tile_width 480 --tile_height 600 --gutter 8 \
      --title "$name the $role — Alderwick recut turnaround  |  Baku 0.7.5 / Blender 5.3 EEVEE" \
      --labels '["Front","Three-quarter","Side","Back"]' \
      --detail true >"$BUILD_DIR/$id-turnaround.json" 2>"$BUILD_DIR/$id-turnaround.err"; then
    echo "!! $id turnaround sheet failed; tail of $BUILD_DIR/$id-turnaround.err:" >&2
    tail -c 2000 "$BUILD_DIR/$id-turnaround.err" >&2 || true
    exit 1
  fi
  echo "[preview] ok ($id)"
}

render_previews farmer "Rowan" "player farmer" "FarmerRig" "FarmerBody" "farmer.png" "true"
render_previews wren "Wren" "village guide" "WrenRig" "WrenBody" "wren.png" "false"
render_previews pip "Pip" "village merchant" "PipRig" "PipBody" "pip.png" "false"
render_previews bram "Bram" "village elder" "BramRig" "BramBody" "bram.png" "false"
render_previews tilly "Tilly" "village gardener" "TillyRig" "TillyBody" "tilly.png" "false"

# 3. Tile the farmer's four clip stills into a labelled 2x2 sheet (no GPU).
echo "[sheet] composing previews/characters/farmer-clips.png ..."
if ! ba --session "$S_SHEET" render.contact_sheet \
    --path "$PREVIEW_DIR/farmer-clips.png" \
    --images "[\"$PREVIEW_DIR/farmer-walk.png\",\"$PREVIEW_DIR/farmer-run.png\",\"$PREVIEW_DIR/farmer-jump.png\",\"$PREVIEW_DIR/farmer-use.png\"]" \
    --cols 2 --tile_width 512 --tile_height 512 --gutter 10 \
    --title "Rowan the farmer — Alderwick recut animation clips  |  Baku 0.7.5 / Blender 5.3 EEVEE" \
    --labels '["Walk 1.0 s loop","Run 0.7 s loop","Jump 0.5 s one-shot","Use 0.6 s one-shot"]' \
    --detail true >"$BUILD_DIR/farmer-clip-sheet.json" 2>"$BUILD_DIR/farmer-clip-sheet.err"; then
  echo "!! farmer clip sheet failed; tail of $BUILD_DIR/farmer-clip-sheet.err:" >&2
  tail -c 2000 "$BUILD_DIR/farmer-clip-sheet.err" >&2 || true
  exit 1
fi

# Baku writes a cells.json sidecar next to every contact sheet; keep previews clean.
rm -f "$PREVIEW_DIR"/*.cells.json

# 4. Independent validation + recut proportion checks + HM identity guard +
#    Khronos validator + repeatability + manifest.
echo ""
node "$SCRIPTS_DIR/validate.mjs"

# 5. Make the public outputs world-readable so a local web server or another
# user can serve them. (Baku writes its PNGs with owner-only permissions.)
chmod 755 "$PUBLIC_DIR" "$PREVIEW_DIR" 2>/dev/null || true
chmod 644 "$PUBLIC_DIR"/*.glb "$PUBLIC_DIR"/manifest.json "$PREVIEW_DIR"/*.png 2>/dev/null || true
