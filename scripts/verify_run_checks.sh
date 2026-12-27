#!/bin/sh
# A check that fails must fail `just check` and `just build`.
set -eu

REPO_ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
RUN_CHECKS="$REPO_ROOT/scripts/run-checks.sh"

fail() {
  echo "[fail] $*" >&2
  exit 1
}

printf '%s\n' '# comment' '' 'true' 'echo quiet' | sh "$RUN_CHECKS" > /dev/null || fail "passing checks failed"

if output="$(printf 'true\necho why; exit 3\ntrue' | sh "$RUN_CHECKS" 2>&1)"; then
  fail "a failed check was ignored"
fi
printf '%s\n' "$output" | grep -qx 'why' || fail "the output of a failed check is missing"

if printf 'true\nfalse' | sh "$RUN_CHECKS" > /dev/null 2>&1; then
  fail "a last line without a newline was skipped"
fi
if sh "$RUN_CHECKS" < /dev/null > /dev/null 2>&1; then
  fail "an empty list passed"
fi
echo "[ok] run-checks.sh fails when one check fails, and shows its output"
