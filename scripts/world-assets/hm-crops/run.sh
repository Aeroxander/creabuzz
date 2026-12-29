#!/usr/bin/env bash
# Rebuild the Harvest Moon-inspired original crop stage assets end to end:
#   Baku/Psychoscript generator -> 19 combined GLBs -> preview renders ->
#   validation -> manifest.json.
#
#   bash scripts/world-assets/hm-crops/run.sh [--no-previews] [--no-flowers]
#
# Options / environment:
#   --previews            render previews (default when HM_CROPS_PREVIEWS is unset/1)
#   --no-previews         skip preview renders (GLBs + manifest are still built)
#   --no-flowers          build only the 15 standard crops (skip the 4 optional flower extras)
#   HM_CROPS_PREVIEWS     0/1, default 1
#   HM_CROPS_INCLUDE_FLOWERS  0/1, default 1
#   HM_CROPS_SESSION      Baku session name (default: hm-crops) — only this session is reset/closed
#   BAKU_RUNTIME_DIR      shared Baku state/cache root (default: /tmp/creaton-baku-runtime)
#   BAKU_BUILD_DIR        JSON reports from Baku (default: /tmp/creaton-hm-crops-build)
#
# Writes only inside scripts/world-assets/hm-crops/ (never at runtime),
# gameweb/public/world-assets/hm/crops/, gameweb/public/world-assets/hm/previews/crops/
# and the Baku build-report dir above. No other Baku sessions or runtime dirs are
# touched. Nothing is committed or staged.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SCRIPT_DIR="$REPO_ROOT/scripts/world-assets/hm-crops"
ASSETS_DIR="$REPO_ROOT/gameweb/public/world-assets/hm/crops"
PREVIEW_DIR="$REPO_ROOT/gameweb/public/world-assets/hm/previews/crops"
BUILD_DIR="${BAKU_BUILD_DIR:-/tmp/creaton-hm-crops-build}"
SESSION="${HM_CROPS_SESSION:-hm-crops}"
export BAKU_RUNTIME_DIR="${BAKU_RUNTIME_DIR:-/tmp/creaton-baku-runtime}"
export PATH="$HOME/.local/bin:$PATH"

PREVIEWS="${HM_CROPS_PREVIEWS:-1}"
FLOWERS="${HM_CROPS_INCLUDE_FLOWERS:-1}"
for arg in "$@"; do
  case "$arg" in
    --previews) PREVIEWS=1 ;;
    --no-previews) PREVIEWS=0 ;;
    --no-flowers) FLOWERS=0 ;;
    -h|--help)
      awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "${BASH_SOURCE[0]}"
      exit 0
      ;;
    *)
      echo "unknown option: $arg (try --help)" >&2
      exit 2
      ;;
  esac
done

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

mkdir -p "$ASSETS_DIR" "$PREVIEW_DIR" "$BUILD_DIR"
echo "Baku:        $(ba --version)"
echo "session:     $SESSION (only this session is reset/closed)"
echo "runtime dir: $BAKU_RUNTIME_DIR"
echo "build dir:   $BUILD_DIR"
echo "outputs:     $ASSETS_DIR"
echo "previews:    $PREVIEW_DIR ($([ "$PREVIEWS" = "1" ] && echo on || echo off))"
echo "flowers:     $([ "$FLOWERS" = "1" ] && echo on || echo off)"
echo ""

cleanup() {
  # Close only the session this script owns; ignore "already closed".
  ba --session "$SESSION" session.shutdown >/dev/null 2>&1 || true
}
trap cleanup EXIT

# 1. Reset our own session so reruns start from a clean scene and deterministic names.
ba --session "$SESSION" session.reset --width 1024 --height 600 --samples 40 >/dev/null

# 2. Generate every crop GLB (the Baku script exports an explicit stage-object list per crop).
echo "[build] generating crop GLBs ..."
INCLUDE_JSON=$([ "$FLOWERS" = "1" ] && echo true || echo false)
if ! ba --session "$SESSION" script "$SCRIPT_DIR/build-crops.js" --root "$REPO_ROOT" --timeout_ms 900000 \
    --params "{\"outDir\":\"$ASSETS_DIR\",\"includeFlowers\":$INCLUDE_JSON}" \
    >"$BUILD_DIR/build.json" 2>"$BUILD_DIR/build.err"; then
  echo "!! crop generation failed; tail of $BUILD_DIR/build.err:" >&2
  tail -c 3000 "$BUILD_DIR/build.err" >&2 || true
  tail -c 1200 "$BUILD_DIR/build.json" >&2 || true
  exit 1
fi
echo "[build] ok"

# 3. Preview renders (optional; a preview failure must not invalidate already-exported GLBs).
if [ "$PREVIEWS" = "1" ]; then
  echo "[previews] rendering line-ups, mature close-ups and contact sheets ..."
  if ! ba --session "$SESSION" script "$SCRIPT_DIR/preview-crops.js" --root "$REPO_ROOT" --timeout_ms 900000 \
      --params "{\"previewDir\":\"$PREVIEW_DIR\"}" \
      >"$BUILD_DIR/previews.json" 2>"$BUILD_DIR/previews.err"; then
    echo "!! preview rendering failed (GLBs are unaffected); tail of $BUILD_DIR/previews.err:" >&2
    tail -c 2500 "$BUILD_DIR/previews.err" >&2 || true
    echo "   continuing to validation/manifest (previews will be reported as missing)" >&2
  else
    echo "[previews] ok"
  fi
  # Baku writes a cells.json sidecar next to every contact sheet; keep previews clean.
  rm -f "$PREVIEW_DIR"/*.cells.json
fi

# 4. Validate GLBs/previews and write the manifest.
echo "[validate] checking GLBs, previews and writing manifest ..."
node "$SCRIPT_DIR/validate.mjs" --build-dir "$BUILD_DIR"

# 5. Baku writes GLBs owner-only; make the public outputs world-readable.
chmod 644 "$ASSETS_DIR"/*.glb "$ASSETS_DIR"/manifest.json "$PREVIEW_DIR"/*.png 2>/dev/null || true

echo ""
echo "Done. Assets: $ASSETS_DIR"
echo "      Previews: $PREVIEW_DIR"
echo "      Manifest: $ASSETS_DIR/manifest.json"
