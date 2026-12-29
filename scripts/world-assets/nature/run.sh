#!/usr/bin/env bash
# Rebuild the Nature pack from the raw Quaternius glTF folder:
#   1. convert.mjs  — strip, embed, resize and compress the eight curated models
#   2. preview.js   — optional Baku/EEVEE hero renders (when `ba` is installed)
#   3. contact sheet (Baku render.contact_sheet)
#   4. validate.mjs — byte-level GLB/texture checks + manifest writer
#
#   bash scripts/world-assets/nature/run.sh [--source DIR]
#
# Environment:
#   QUATERNIUS_NATURE_SRC    raw glTF folder (also --source; see README)
#   NATURE_BUILD_DIR         intermediates + reports   (default: /tmp/creaton-nature-build)
#   RENDER_PREVIEWS=0        skip Baku preview renders (validate allows missing previews)
#   BAKU_RUNTIME_DIR         Baku state/cache root     (default: /tmp/creaton-baku-runtime)
#
# Nothing here writes outside scripts/world-assets/nature/**, the generated
# public folder gameweb/public/world-assets/nature/** and the /tmp build dir.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
HERE="$REPO_ROOT/scripts/world-assets/nature"
PUBLIC_DIR="$REPO_ROOT/gameweb/public/world-assets/nature"
PREVIEW_DIR="$PUBLIC_DIR/previews"
BUILD_DIR="${NATURE_BUILD_DIR:-/tmp/creaton-nature-build}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/creaton-baku-runtime}"
export PATH="$HOME/.local/bin:$PATH"

if [ -f "$REPO_ROOT/bin/activate-hermit" ]; then
  # shellcheck disable=SC1091
  . "$REPO_ROOT/bin/activate-hermit" >/dev/null 2>&1 || true
fi

if ! command -v node >/dev/null 2>&1; then
  echo "!! node was not found; install Node 24 (or activate the repo hermit toolchain) and retry." >&2
  exit 1
fi

mkdir -p "$PUBLIC_DIR" "$BUILD_DIR"
echo "Node:        $(node --version)"
echo "runtime dir: $BAKU_RUNTIME_DIR"
echo "build dir:   $BUILD_DIR"
echo "outputs:     $PUBLIC_DIR"
echo ""

S_PREVIEW="creaton-nature-preview"
S_SHEET="creaton-nature-sheet"
cleanup() {
  for session in "$S_PREVIEW" "$S_SHEET"; do
    ba --session "$session" session.shutdown >/dev/null 2>&1 || true
  done
}
trap cleanup EXIT

node "$HERE/convert.mjs" --build-dir "$BUILD_DIR" "$@"
cp "$HERE/LICENSE.txt" "$PUBLIC_DIR/LICENSE.txt"
echo ""

VALIDATE_ARGS=(--build-dir "$BUILD_DIR")
if [ "${RENDER_PREVIEWS:-auto}" != "0" ] && command -v ba >/dev/null 2>&1; then
  echo "Baku:        $(ba --version)"
  mkdir -p "$PREVIEW_DIR"
  rm -f "$PREVIEW_DIR"/*.cells.json
  MODELS_JSON="$(node "$HERE/preview-params.mjs")"
  PARAMS="$(node -e 'console.log(JSON.stringify({outDir:process.argv[1],previewDir:process.argv[2],models:JSON.parse(process.argv[3])}))' \
    "$PUBLIC_DIR" "$PREVIEW_DIR" "$MODELS_JSON")"
  echo "[previews] rendering 8 hero previews in session '$S_PREVIEW' ..."
  ba --session "$S_PREVIEW" session.reset --width 1024 --height 768 --samples 32 >/dev/null
  if ! ba --session "$S_PREVIEW" script "$HERE/preview.js" --root "$REPO_ROOT" \
      --module_paths "$REPO_ROOT/scripts/world-assets" --timeout_ms 900000 \
      --params "$PARAMS" >"$BUILD_DIR/previews.json" 2>"$BUILD_DIR/previews.err"; then
    echo "!! preview rendering failed; tail of $BUILD_DIR/previews.err:" >&2
    tail -c 2500 "$BUILD_DIR/previews.err" >&2 || true
    exit 1
  fi
  echo "[previews] ok"

  echo "[sheet] composing previews/contact-sheet.png ..."
  LABELS='["oak-tree.glb","pine-tree.glb","bush.glb","flower-bush.glb","flowers.glb","grass.glb","rock.glb","mushroom.glb"]'
  IMAGES="$(node -e 'const dir=process.argv[1]; const ids=["oak-tree","pine-tree","bush","flower-bush","flowers","grass","rock","mushroom"]; console.log(JSON.stringify(ids.map(id=>`${dir}/${id}.png`)))' "$PREVIEW_DIR")"
  if ! ba --session "$S_SHEET" render.contact_sheet \
      --path "$PREVIEW_DIR/contact-sheet.png" \
      --images "$IMAGES" \
      --cols 4 --tile_width 512 --tile_height 384 --gutter 12 \
      --title "Creaton nature pack  |  Quaternius Stylized Nature MegaKit (CC0) -> GLB  |  oak, pine, bush, flower-bush, flowers, grass, rock, mushroom" \
      --labels "$LABELS" --detail true >"$BUILD_DIR/sheet.json" 2>"$BUILD_DIR/sheet.err"; then
    echo "!! contact sheet failed; tail of $BUILD_DIR/sheet.err:" >&2
    tail -c 2000 "$BUILD_DIR/sheet.err" >&2 || true
    exit 1
  fi
  echo "[sheet] ok"
  rm -f "$PREVIEW_DIR"/*.cells.json
  chmod 644 "$PREVIEW_DIR"/*.png
  VALIDATE_ARGS+=(--require-previews)
else
  echo "[previews] skipped (Baku not installed or RENDER_PREVIEWS=0); previews are optional for conversion."
fi

echo ""
node "$HERE/validate.mjs" "${VALIDATE_ARGS[@]}"
chmod 644 "$PUBLIC_DIR"/*.glb "$PUBLIC_DIR"/LICENSE.txt
