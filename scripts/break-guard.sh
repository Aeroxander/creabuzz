#!/usr/bin/env bash
#
# scripts/break-guard.sh: break one guard once, see its test go red, and put the file back.
#
#   scripts/break-guard.sh <file> <old text> <new text> <test file>...
#
# <file> is a path from the repository root; <old text> must occur in it (the first occurrence is replaced by <new text>,
# which may be empty to delete the line); the test files are paths from web/ (node tests, run as `pnpm test` runs them).
# Prints RED when a test failed (the guard is held by a test) and GREEN when every test still passed (the guard is not held:
# add a test). The file is always restored, even when the run is interrupted. It never touches git.
#
# Run it with the toolchain active (`. ./bin/activate-hermit`). One break per call, so each result names its own guard.

set -uo pipefail
[[ $# -ge 4 ]] || { echo "usage: $0 <file> <old text> <new text> <test file>..." >&2; exit 2; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FILE="$ROOT/$1"
OLD="$2"
NEW="$3"
shift 3
[[ -f "$FILE" ]] || { echo "no such file: $1" >&2; exit 2; }
SAVED="$(mktemp)"
cp "$FILE" "$SAVED"
trap 'cp "$SAVED" "$FILE"; rm -f "$SAVED"' EXIT

OLD="$OLD" NEW="$NEW" python3 - "$FILE" <<'PY' || { echo "the old text is not in $FILE" >&2; exit 3; }
import os, sys
path = sys.argv[1]
text = open(path).read()
old = os.environ["OLD"]
if old not in text:
    sys.exit(1)
open(path, "w").write(text.replace(old, os.environ["NEW"], 1))
PY

cd "$ROOT/web" || exit 2
out="$(nice node --experimental-strip-types --test "$@" 2>&1)"
if grep -q '^ℹ fail 0' <<<"$out"; then
  echo "GREEN (the guard is NOT held by these tests): $OLD"
  exit 1
fi
echo "RED (held): $(grep '^✖' <<<"$out" | head -3 | tr '\n' '|')"
